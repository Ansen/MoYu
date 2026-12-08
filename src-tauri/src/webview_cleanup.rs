use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
#[cfg(not(test))]
use tauri::AppHandle;
#[cfg(all(not(test), target_os = "windows"))]
use tauri::Manager;

/// 启动后延迟多久执行后台 WebView 缓存清理（秒）
/// 避开冷启动窗口渲染、音频初始化与前端首屏加载高峰
pub const CLEANUP_DELAY_SECS: u64 = 60;

/// 当前应用（com.moyu.desktop）缓存触发清理的总大小阈值（50 MB）
pub const CURRENT_APP_CACHE_THRESHOLD_BYTES: u64 = 50 * 1024 * 1024;

/// 历史遗留应用标识目录（同级于 %LOCALAPPDATA%\com.moyu.desktop）
pub const LEGACY_APP_IDENTIFIERS: &[&str] = &["com.moyu.app"];

/// WebView2 数据目录名
const EBWEBVIEW_DIR_NAME: &str = "EBWebView";

/// 仅允许清理的纯缓存与后台组件子目录白名单（相对 EBWebView 目录）
/// 严禁包含 Default/Local Storage、Default/IndexedDB、Default/Preferences 等用户数据目录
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

/// 单次清理执行统计结果
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct CleanupReport {
    /// 白名单缓存目录清理前扫描到的总字节数
    pub scanned_bytes: u64,
    /// 是否达到阈值并执行了清理
    pub triggered: bool,
    /// 成功删除的文件数
    pub removed_files: u64,
    /// 成功释放的字节数
    pub freed_bytes: u64,
    /// 因进程占用或权限限制被跳过的文件数
    pub skipped_locked: u64,
}

/// 延迟清理任务的取消信号状态（托管于 Tauri State，应用提前退出时立即中断等待）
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

/// 单个待清理目标（EBWebView 目录路径 + 触发阈值）
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleanupTarget {
    pub label: String,
    pub ebwebview_dir: PathBuf,
    pub threshold_bytes: u64,
}

/// 根据当前应用的 app_local_data_dir 解析出当前应用与历史遗留应用的清理目标
pub fn resolve_cleanup_targets(current_app_local_data_dir: &Path) -> Vec<CleanupTarget> {
    let mut targets = Vec::new();

    let current_label = current_app_local_data_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("current")
        .to_string();

    targets.push(CleanupTarget {
        label: current_label.clone(),
        ebwebview_dir: current_app_local_data_dir.join(EBWEBVIEW_DIR_NAME),
        threshold_bytes: CURRENT_APP_CACHE_THRESHOLD_BYTES,
    });

    if let Some(parent_dir) = current_app_local_data_dir.parent() {
        for &legacy_id in LEGACY_APP_IDENTIFIERS {
            if legacy_id == current_label {
                continue;
            }
            targets.push(CleanupTarget {
                label: legacy_id.to_string(),
                ebwebview_dir: parent_dir.join(legacy_id).join(EBWEBVIEW_DIR_NAME),
                // 历史旧版本目录已不再运行，只要存在缓存即直接清理
                threshold_bytes: 0,
            });
        }
    }

    targets
}

/// 递归统计目录内所有普通文件的总大小（字节），跳过符号链接与不可读项
fn calculate_dir_size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };

    let mut total = 0_u64;
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_file() {
            if let Ok(meta) = entry.metadata() {
                total = total.saturating_add(meta.len());
            }
        } else if file_type.is_dir() {
            total = total.saturating_add(calculate_dir_size(&entry.path()));
        }
    }
    total
}

/// 尽力递归清理目录内文件；被进程锁定的文件静默跳过，并尝试移除已清空的子目录
fn best_effort_clear_dir(dir: &Path, report: &mut CleanupReport) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            best_effort_clear_dir(&path, report);
            // 若子目录已清空则顺带删除空目录，非空（含被锁定文件）时静默保留
            let _ = fs::remove_dir(&path);
        } else if file_type.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            match fs::remove_file(&path) {
                Ok(()) => {
                    report.removed_files = report.removed_files.saturating_add(1);
                    report.freed_bytes = report.freed_bytes.saturating_add(size);
                }
                Err(_) => {
                    report.skipped_locked = report.skipped_locked.saturating_add(1);
                }
            }
        }
    }
}

/// 按白名单和大小阈值清理指定 EBWebView 目录中的缓存与无用组件
pub fn cleanup_webview_caches_in_dir(
    ebwebview_dir: &Path,
    threshold_bytes: u64,
) -> CleanupReport {
    let mut report = CleanupReport::default();
    if !ebwebview_dir.is_dir() {
        return report;
    }

    let existing_subdirs: Vec<PathBuf> = SAFE_CACHE_SUBDIRS
        .iter()
        .map(|rel| ebwebview_dir.join(rel))
        .filter(|p| p.is_dir())
        .collect();

    if existing_subdirs.is_empty() {
        return report;
    }

    let total_bytes: u64 = existing_subdirs
        .iter()
        .map(|dir| calculate_dir_size(dir))
        .sum();
    report.scanned_bytes = total_bytes;

    if total_bytes == 0 || total_bytes < threshold_bytes {
        return report;
    }

    report.triggered = true;
    for dir in &existing_subdirs {
        best_effort_clear_dir(dir, &mut report);
    }

    report
}

/// 启动后台延迟清理线程（仅在应用启动 CLEANUP_DELAY_SECS 秒后执行，不阻塞冷启动）
#[cfg(not(test))]
pub fn spawn_delayed_webview_cleanup(app: AppHandle) {
    // WebView2 EBWebView 目录机制仅存在于 Windows 平台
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
        let targets = resolve_cleanup_targets(&local_data_dir);

        let _ = std::thread::Builder::new()
            .name("webview-cache-cleanup".to_string())
            .spawn(move || {
                if !state.wait_or_cancelled(Duration::from_secs(CLEANUP_DELAY_SECS)) {
                    return;
                }

                for target in targets {
                    let report = cleanup_webview_caches_in_dir(
                        &target.ebwebview_dir,
                        target.threshold_bytes,
                    );
                    if report.triggered {
                        log::info!(
                            "WebView 延迟缓存清理完成 [{}]: 扫描 {:.2} MB, 删除 {} 个文件, 释放 {:.2} MB, 跳过占用 {} 个",
                            target.label,
                            report.scanned_bytes as f64 / (1024.0 * 1024.0),
                            report.removed_files,
                            report.freed_bytes as f64 / (1024.0 * 1024.0),
                            report.skipped_locked
                        );
                    }
                }
            });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Instant, SystemTime, UNIX_EPOCH};

    static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

    fn create_temp_root(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let seq = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("moyu_wv_cleanup_{prefix}_{nanos}_{seq}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_bytes(path: &Path, len: usize) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, vec![b'a'; len]).unwrap();
    }

    #[test]
    fn skips_cleanup_when_below_threshold() {
        let root = create_temp_root("below_threshold");
        let eb = root.join("EBWebView");
        let cache_file = eb.join("Default/Cache/Cache_Data/f_000001");
        write_bytes(&cache_file, 1024);

        let report = cleanup_webview_caches_in_dir(&eb, 4096);
        assert!(!report.triggered);
        assert_eq!(report.scanned_bytes, 1024);
        assert_eq!(report.removed_files, 0);
        assert!(cache_file.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cleans_only_safe_cache_dirs_and_preserves_user_storage() {
        let root = create_temp_root("preserve_storage");
        let eb = root.join("EBWebView");

        // 应被清理的缓存与组件文件
        let cache_file = eb.join("Default/Cache/Cache_Data/f_000001");
        let code_cache_file = eb.join("Default/Code Cache/js/chunk_1");
        let crx_file = eb.join("component_crx_cache/pkg_1.crx");
        write_bytes(&cache_file, 2048);
        write_bytes(&code_cache_file, 3072);
        write_bytes(&crx_file, 1024);

        // 必须保留的用户数据文件
        let local_storage_file = eb.join("Default/Local Storage/leveldb/000003.log");
        let prefs_file = eb.join("Default/Preferences");
        let indexed_db_file = eb.join("Default/IndexedDB/data.ldb");
        write_bytes(&local_storage_file, 512);
        write_bytes(&prefs_file, 256);
        write_bytes(&indexed_db_file, 512);

        let report = cleanup_webview_caches_in_dir(&eb, 4096);
        assert!(report.triggered);
        assert_eq!(report.scanned_bytes, 6144);
        assert_eq!(report.removed_files, 3);
        assert_eq!(report.freed_bytes, 6144);
        assert_eq!(report.skipped_locked, 0);

        // 缓存文件已删除
        assert!(!cache_file.exists());
        assert!(!code_cache_file.exists());
        assert!(!crx_file.exists());

        // 用户数据丝毫未动
        assert!(local_storage_file.exists());
        assert!(prefs_file.exists());
        assert!(indexed_db_file.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolves_current_and_legacy_com_moyu_app_targets() {
        let root = create_temp_root("resolve_targets");
        let desktop_dir = root.join("com.moyu.desktop");
        let targets = resolve_cleanup_targets(&desktop_dir);

        assert_eq!(targets.len(), 2);
        assert_eq!(targets[0].label, "com.moyu.desktop");
        assert_eq!(targets[0].ebwebview_dir, desktop_dir.join("EBWebView"));
        assert_eq!(targets[0].threshold_bytes, CURRENT_APP_CACHE_THRESHOLD_BYTES);

        assert_eq!(targets[1].label, "com.moyu.app");
        assert_eq!(
            targets[1].ebwebview_dir,
            root.join("com.moyu.app").join("EBWebView")
        );
        assert_eq!(targets[1].threshold_bytes, 0);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cancel_interrupts_delayed_wait_immediately() {
        let state = WebviewCleanupState::default();
        let state_clone = state.clone();

        let handle = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            state_clone.cancel();
        });

        let start = Instant::now();
        let should_run = state.wait_or_cancelled(Duration::from_secs(30));
        let elapsed = start.elapsed();

        handle.join().unwrap();
        assert!(!should_run);
        assert!(elapsed < Duration::from_secs(2));
    }
}
