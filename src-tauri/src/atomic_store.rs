use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
#[cfg(not(test))]
use tauri::{AppHandle, Manager, State};

/// 阅读进度与兼容旧版设置的存储文件名
pub const READING_SETTINGS_FILE: &str = "moyu-reader-settings.json";
const READING_PROGRESS_PREFIX: &str = "progress_";

static TMP_FILE_SEQ: AtomicU64 = AtomicU64::new(0);

type ProgressMap = serde_json::Map<String, serde_json::Value>;

/// 串行化对 moyu-reader-settings.json 的读写（Tauri State 托管）
#[derive(Default)]
pub struct ReadingProgressStore {
    lock: Arc<Mutex<()>>,
}

impl ReadingProgressStore {
    /// 在阻塞线程池中持锁执行文件操作，避免阻塞异步运行时
    async fn run_locked<F, T>(&self, op: F) -> Result<T, String>
    where
        F: FnOnce() -> Result<T, String> + Send + 'static,
        T: Send + 'static,
    {
        let lock = Arc::clone(&self.lock);
        tauri::async_runtime::spawn_blocking(move || {
            let _guard = lock.lock().map_err(|_| "阅读进度锁已中毒".to_string())?;
            op()
        })
        .await
        .map_err(|e| format!("阅读进度任务异常中断: {e}"))?
    }

    pub async fn load_from_path(
        &self,
        path: PathBuf,
        book_id: String,
    ) -> Result<Option<serde_json::Value>, String> {
        self.run_locked(move || read_reading_progress_from_file(&path, &book_id))
            .await
    }

    pub async fn save_to_path(
        &self,
        path: PathBuf,
        book_id: String,
        value: serde_json::Value,
    ) -> Result<(), String> {
        self.run_locked(move || write_reading_progress_to_file(&path, &book_id, value))
            .await
    }
}

/// Windows 下杀软/索引器可能瞬时占用目标文件，对 rename 做有限重试
fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    const RETRY_DELAYS_MS: [u64; 3] = [10, 25, 50];
    let mut attempt = 0;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(err) => {
                let transient = err.kind() == io::ErrorKind::PermissionDenied
                    || matches!(err.raw_os_error(), Some(5) | Some(32));
                if !transient || attempt >= RETRY_DELAYS_MS.len() {
                    return Err(err);
                }
                std::thread::sleep(Duration::from_millis(RETRY_DELAYS_MS[attempt]));
                attempt += 1;
            }
        }
    }
}

/// 原子写入：同目录唯一临时文件写入并 sync_all，关闭句柄后 rename 覆盖目标
pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let pid = std::process::id();

    let (tmp_path, mut tmp_file) = loop {
        let seq = TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!("{file_name}.tmp.{pid}.{seq}"));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => break (candidate, file),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    };

    let write_res = tmp_file
        .write_all(bytes)
        .and_then(|_| tmp_file.sync_all());
    // Windows 下必须先关闭句柄再 rename
    drop(tmp_file);

    let result = write_res.and_then(|_| rename_with_retry(&tmp_path, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    result
}

fn is_valid_progress_value(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::String(s) => !s.is_empty(),
        serde_json::Value::Number(n) => n.as_f64().is_some_and(|v| v.is_finite()),
        _ => false,
    }
}

/// 读取既有 JSON 对象：文件不存在视为空；其它 I/O 错误返回 Err；
/// 内容损坏时（仅写入路径允许）告警并按空对象重建。
fn read_progress_object(path: &Path, rebuild_corrupt: bool) -> Result<ProgressMap, String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(ProgressMap::new()),
        Err(err) => return Err(format!("读取阅读进度失败: {err}")),
    };
    match serde_json::from_slice(&bytes) {
        Ok(serde_json::Value::Object(map)) => Ok(map),
        _ if rebuild_corrupt => {
            log::warn!("阅读进度文件已损坏，将按空对象重建: {:?}", path);
            Ok(ProgressMap::new())
        }
        _ => Err("阅读进度文件已损坏".to_string()),
    }
}

/// 只读加载单本书籍进度，不修改文件
pub fn read_reading_progress_from_file(
    path: &Path,
    book_id: &str,
) -> Result<Option<serde_json::Value>, String> {
    if book_id.is_empty() {
        return Ok(None);
    }
    let map = read_progress_object(path, false)?;
    Ok(map.get(&format!("{READING_PROGRESS_PREFIX}{book_id}")).cloned())
}

/// 原子写入单本书籍进度（保留文件内其它字段）
pub fn write_reading_progress_to_file(
    path: &Path,
    book_id: &str,
    value: serde_json::Value,
) -> Result<(), String> {
    if book_id.is_empty() {
        return Ok(());
    }
    if !is_valid_progress_value(&value) {
        return Err("无效的阅读进度值".to_string());
    }
    let mut map = read_progress_object(path, true)?;
    map.insert(format!("{READING_PROGRESS_PREFIX}{book_id}"), value);
    let bytes = serde_json::to_vec_pretty(&serde_json::Value::Object(map))
        .map_err(|e| format!("序列化阅读进度失败: {e}"))?;
    atomic_write_bytes(path, &bytes).map_err(|e| format!("原子写入阅读进度失败: {e}"))
}

#[cfg(not(test))]
fn reading_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    Ok(dir.join(READING_SETTINGS_FILE))
}

/// 读取指定书籍的阅读进度
#[cfg(not(test))]
#[tauri::command]
pub async fn load_reading_progress(
    app: AppHandle,
    state: State<'_, ReadingProgressStore>,
    book_id: String,
) -> Result<Option<serde_json::Value>, String> {
    let path = reading_settings_path(&app)?;
    state.load_from_path(path, book_id).await
}

/// 保存指定书籍的阅读进度
#[cfg(not(test))]
#[tauri::command]
pub async fn save_reading_progress(
    app: AppHandle,
    state: State<'_, ReadingProgressStore>,
    book_id: String,
    value: serde_json::Value,
) -> Result<(), String> {
    let path = reading_settings_path(&app)?;
    state.save_to_path(path, book_id, value).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "moyu_atomic_test_{label}_{}_{ts}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn atomic_write_creates_overwrites_without_tmp_residue() {
        let dir = make_temp_dir("write");
        let target = dir.join("nested").join("config.json");

        atomic_write_bytes(&target, br#"{"v":1}"#).unwrap();
        atomic_write_bytes(&target, br#"{"v":2}"#).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"v":2}"#);

        let has_tmp = fs::read_dir(target.parent().unwrap())
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".tmp."));
        assert!(!has_tmp);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_progress_preserves_other_keys_and_rejects_invalid() {
        let dir = make_temp_dir("keys");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, br#"{"theme":"dark","progress_a":1}"#).unwrap();

        write_reading_progress_to_file(&path, "b", serde_json::json!("cfi-1")).unwrap();
        assert_eq!(
            read_reading_progress_from_file(&path, "b").unwrap(),
            Some(serde_json::json!("cfi-1"))
        );
        assert_eq!(
            read_reading_progress_from_file(&path, "a").unwrap(),
            Some(serde_json::json!(1))
        );
        let raw: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(raw["theme"], "dark");

        for bad in [
            serde_json::json!(""),
            serde_json::json!(null),
            serde_json::json!(true),
            serde_json::json!({}),
        ] {
            assert!(write_reading_progress_to_file(&path, "c", bad).is_err());
        }
        assert_eq!(read_reading_progress_from_file(&path, "c").unwrap(), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_file_is_rebuilt_on_write_but_load_errors() {
        let dir = make_temp_dir("corrupt");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, b"not json").unwrap();

        assert!(read_reading_progress_from_file(&path, "a").is_err());
        write_reading_progress_to_file(&path, "a", serde_json::json!(5)).unwrap();
        assert_eq!(
            read_reading_progress_from_file(&path, "a").unwrap(),
            Some(serde_json::json!(5))
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn io_error_does_not_overwrite_existing_path() {
        let dir = make_temp_dir("ioerr");
        // 目标路径是目录：读取返回非 NotFound 错误，且目录不会被覆盖
        let path = dir.join(READING_SETTINGS_FILE);
        fs::create_dir_all(&path).unwrap();

        assert!(write_reading_progress_to_file(&path, "a", serde_json::json!(1)).is_err());
        assert!(path.is_dir());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_saves_are_serialized() {
        let dir = make_temp_dir("concurrent");
        let path = dir.join(READING_SETTINGS_FILE);
        let store = Arc::new(ReadingProgressStore::default());

        tauri::async_runtime::block_on(async {
            let mut tasks = Vec::new();
            for i in 0..16 {
                let store = Arc::clone(&store);
                let path = path.clone();
                tasks.push(tauri::async_runtime::spawn(async move {
                    store
                        .save_to_path(path, format!("book{i}"), serde_json::json!(i))
                        .await
                }));
            }
            for t in tasks {
                t.await.unwrap().unwrap();
            }
        });

        for i in 0..16 {
            assert_eq!(
                read_reading_progress_from_file(&path, &format!("book{i}")).unwrap(),
                Some(serde_json::json!(i))
            );
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
