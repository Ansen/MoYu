use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
#[cfg(not(test))]
use tauri::AppHandle;
#[cfg(all(not(test), target_os = "windows"))]
use tauri::Manager;

/// 启动后延迟多久执行后台 WebView 缓存清理（秒），避开冷启动高峰
pub const CLEANUP_DELAY_SECS: u64 = 60;

/// 当前应用缓存触发清理的总大小阈值（50 MB）
pub const CURRENT_APP_CACHE_THRESHOLD_BYTES: u64 = 50 * 1024 * 1024;

/// 历史遗留应用标识目录（同级于当前 app_local_data_dir）
const LEGACY_APP_IDENTIFIERS: &[&str] = &["com.moyu.app"];
const EBWEBVIEW_DIR_NAME: &str = "EBWebView";

/// 仅允许清理的纯缓存与后台组件子目录白名单（严禁包含 Local Storage / IndexedDB / Preferences 等用户数据）
const SAFE_CACHE_SUBDIRS: &[&str] = &[
    "Default/Cache",
    "Default/Code Cache",
    "Default/GPUCache",
    "Default/DawnGraphiteCache",
    "Default/DawnWebGPUCache",
    "GrShaderCache",
    "GPUPersistentCache",
    "ShaderCache",
    "component_crx_cache",
    "Subresource Filter",
    "BrowserMetrics",
];

/// 延迟清理任务的取消信号状态（托管于 Tauri State，应用退出时立即中断等待）
#[derive(Clone, Default)]
pub struct WebviewCleanupState {
    signal: Arc<(Mutex<bool>, Condvar)>,
}

impl WebviewCleanupState {
    /// 通知延迟清理线程取消等待并退出
    pub fn cancel(&self) {
        let (lock, cvar) = &*self.signal;
        if let Ok(mut cancelled) = lock.lock() {
            *cancelled = true;
            cvar.notify_all();
        }
    }

    /// 等待指定时长；若在等待期间收到取消信号则返回 false
    pub fn wait_or_cancelled(&self, delay: Duration) -> bool {
        let (lock, cvar) = &*self.signal;
        let Ok(guard) = lock.lock() else {
            return false;
        };
        if *guard {
            return false;
        }
        let Ok((guard, _)) = cvar.wait_timeout_while(guard, delay, |cancelled| !*cancelled) else {
            return false;
        };
        !*guard
    }
}

/// 递归统计目录内普通文件总字节数，跳过符号链接
fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let ft = entry.file_type().ok()?;
            if ft.is_symlink() {
                None
            } else if ft.is_file() {
                entry.metadata().ok().map(|m| m.len())
            } else if ft.is_dir() {
                Some(dir_size(&entry.path()))
            } else {
                None
            }
        })
        .fold(0_u64, u64::saturating_add)
}

/// 尽力递归清空目录内容（跳过符号链接与被占用文件），返回实际释放的字节数
fn clear_dir(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut freed = 0_u64;
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() {
            freed = freed.saturating_add(clear_dir(&path));
            let _ = fs::remove_dir(&path);
        } else if ft.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            if fs::remove_file(&path).is_ok() {
                freed = freed.saturating_add(size);
            }
        }
    }
    freed
}

/// 按白名单与阈值清理指定 EBWebView 目录；触发清理时返回释放字节数，否则返回 None
pub fn cleanup_webview_caches_in_dir(ebwebview_dir: &Path, threshold_bytes: u64) -> Option<u64> {
    if !ebwebview_dir.is_dir() {
        return None;
    }
    let subdirs: Vec<PathBuf> = SAFE_CACHE_SUBDIRS
        .iter()
        .map(|rel| ebwebview_dir.join(rel))
        .filter(|p| p.is_dir())
        .collect();
    if subdirs.is_empty() {
        return None;
    }

    let total: u64 = subdirs
        .iter()
        .map(|d| dir_size(d))
        .fold(0_u64, u64::saturating_add);
    if total == 0 || total < threshold_bytes {
        return None;
    }

    let freed = subdirs
        .iter()
        .map(|d| clear_dir(d))
        .fold(0_u64, u64::saturating_add);
    Some(freed)
}

/// 启动后台延迟清理线程（仅 Windows WebView2 生效，启动 60s 后执行且可随退出中断）
#[cfg(not(test))]
pub fn spawn_delayed_webview_cleanup(app: AppHandle) {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        return;
    }

    #[cfg(target_os = "windows")]
    {
        let Ok(local_data_dir) = app.path().app_local_data_dir() else {
            return;
        };
        let state = app.state::<WebviewCleanupState>().inner().clone();
        let current_label = local_data_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("current")
            .to_string();

        let mut targets = vec![(
            current_label.clone(),
            local_data_dir.join(EBWEBVIEW_DIR_NAME),
            CURRENT_APP_CACHE_THRESHOLD_BYTES,
        )];
        if let Some(parent) = local_data_dir.parent() {
            for &legacy_id in LEGACY_APP_IDENTIFIERS {
                if legacy_id != current_label {
                    targets.push((
                        legacy_id.to_string(),
                        parent.join(legacy_id).join(EBWEBVIEW_DIR_NAME),
                        0,
                    ));
                }
            }
        }

        let _ = std::thread::Builder::new()
            .name("webview-cache-cleanup".to_string())
            .spawn(move || {
                if !state.wait_or_cancelled(Duration::from_secs(CLEANUP_DELAY_SECS)) {
                    return;
                }
                for (label, dir, threshold) in targets {
                    if let Some(freed) = cleanup_webview_caches_in_dir(&dir, threshold) {
                        log::info!(
                            "WebView 延迟缓存清理完成 [{label}]: 释放 {:.2} MB",
                            freed as f64 / (1024.0 * 1024.0)
                        );
                    }
                }
            });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Instant, SystemTime, UNIX_EPOCH};

    fn write_bytes(path: &Path, len: usize) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, vec![b'a'; len]).unwrap();
    }

    #[test]
    fn cleans_only_whitelist_dirs_respecting_threshold() {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("moyu_wv_cleanup_{}_{}", std::process::id(), ts));
        let eb = root.join(EBWEBVIEW_DIR_NAME);

        let cache_file = eb.join("Default/Cache/Cache_Data/f_000001");
        let code_cache = eb.join("Default/Code Cache/js/chunk_1");
        let local_storage = eb.join("Default/Local Storage/leveldb/000003.log");
        let prefs = eb.join("Default/Preferences");
        write_bytes(&cache_file, 2048);
        write_bytes(&local_storage, 512);
        write_bytes(&prefs, 256);

        // 低于阈值时跳过清理
        assert_eq!(cleanup_webview_caches_in_dir(&eb, 4096), None);
        assert!(cache_file.exists());

        // 达到阈值后仅删除白名单缓存，保留用户数据
        write_bytes(&code_cache, 3072);
        assert_eq!(cleanup_webview_caches_in_dir(&eb, 4096), Some(5120));
        assert!(!cache_file.exists());
        assert!(!code_cache.exists());
        assert!(local_storage.exists());
        assert!(prefs.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cancel_interrupts_wait_immediately() {
        let state = WebviewCleanupState::default();
        let cloned = state.clone();
        let handle = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            cloned.cancel();
        });

        let start = Instant::now();
        assert!(!state.wait_or_cancelled(Duration::from_secs(30)));
        assert!(start.elapsed() < Duration::from_secs(2));
        handle.join().unwrap();
    }
}
