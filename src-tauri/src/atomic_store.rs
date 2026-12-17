use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
#[cfg(not(test))]
use tauri::{AppHandle, Manager, State};

/// 阅读进度与兼容旧版设置的存储文件名
pub const READING_SETTINGS_FILE: &str = "moyu-reader-settings.json";
const READING_PROGRESS_PREFIX: &str = "progress_";

static TMP_FILE_SEQ: AtomicU64 = AtomicU64::new(0);

/// 托管在 Tauri State 中的阅读进度原子存储锁，串行化对 moyu-reader-settings.json 的读写
#[derive(Default)]
pub struct ReadingProgressStore {
    persist_lock: Arc<Mutex<()>>,
}

impl ReadingProgressStore {
    pub(crate) async fn run_blocking_with_lock<F, T>(
        &self,
        lock_err: &'static str,
        join_err: &'static str,
        op: F,
    ) -> Result<T, String>
    where
        F: FnOnce() -> Result<T, String> + Send + 'static,
        T: Send + 'static,
    {
        let lock = Arc::clone(&self.persist_lock);
        tauri::async_runtime::spawn_blocking(move || {
            let _guard = lock.lock().map_err(|_| lock_err.to_string())?;
            op()
        })
        .await
        .map_err(|e| format!("{join_err}: {e}"))?
    }

    pub async fn load_from_path(
        &self,
        path: PathBuf,
        book_id: String,
    ) -> Result<Option<serde_json::Value>, String> {
        self.run_blocking_with_lock(
            "获取阅读进度读取锁失败",
            "阅读进度读取任务异常中断",
            move || read_reading_progress_from_file(&path, &book_id),
        )
        .await
    }

    pub async fn save_to_path(
        &self,
        path: PathBuf,
        book_id: String,
        value: serde_json::Value,
    ) -> Result<(), String> {
        self.run_blocking_with_lock(
            "获取阅读进度写入锁失败",
            "阅读进度保存任务异常中断",
            move || write_reading_progress_to_file(&path, &book_id, value),
        )
        .await
    }
}

fn rename_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let retry_delays_ms = [10_u64, 25, 50];
    let mut last_err = None;

    for attempt in 0..=retry_delays_ms.len() {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(err) => {
                let is_transient_lock = err.kind() == std::io::ErrorKind::PermissionDenied
                    || matches!(err.raw_os_error(), Some(5) | Some(32));
                last_err = Some(err);
                if is_transient_lock && attempt < retry_delays_ms.len() {
                    std::thread::sleep(Duration::from_millis(retry_delays_ms[attempt]));
                    continue;
                }
                break;
            }
        }
    }

    Err(last_err.unwrap_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::Other, "atomic rename failed")
    }))
}

/// 原子写入字节到目标文件：
/// 先写入同目录唯一临时文件并执行 sync_all 落盘，关闭句柄后原子 rename 替换目标文件
pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    if !parent.exists() {
        fs::create_dir_all(parent)?;
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let pid = std::process::id();

    let (tmp_path, mut tmp_file) = loop {
        let seq = TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!("{}.tmp.{}.{}", file_name, pid, seq));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => break (candidate, file),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    };

    let write_res = (|| -> std::io::Result<()> {
        tmp_file.write_all(bytes)?;
        tmp_file.sync_all()?;
        Ok(())
    })();

    // Windows 下必须先关闭临时文件句柄再执行 rename
    drop(tmp_file);

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = rename_with_retry(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    #[cfg(unix)]
    if let Ok(dir_handle) = fs::File::open(parent) {
        let _ = dir_handle.sync_all();
    }

    Ok(())
}

/// 仅在操作系统确认进程已不存在时返回 true；权限不足等不确定情况一律保留文件。
#[cfg(unix)]
fn process_has_exited(pid: u32) -> bool {
    extern "C" {
        fn kill(pid: std::os::raw::c_int, signal: std::os::raw::c_int) -> std::os::raw::c_int;
    }
    let Ok(pid) = i32::try_from(pid) else {
        return false;
    };
    // signal 0 只查询进程是否存在，不发送信号。ESRCH 在支持的 Unix 平台上均为 3。
    (unsafe { kill(pid, 0) }) == -1 && std::io::Error::last_os_error().raw_os_error() == Some(3)
}

#[cfg(windows)]
fn process_has_exited(pid: u32) -> bool {
    use std::ffi::c_void;
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit_handle: i32, pid: u32) -> *mut c_void;
        fn WaitForSingleObject(handle: *mut c_void, milliseconds: u32) -> u32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }
    // SYNCHRONIZE；ERROR_INVALID_PARAMETER 表示该 PID 不存在。
    let handle = unsafe { OpenProcess(0x0010_0000, 0, pid) };
    if handle.is_null() {
        return std::io::Error::last_os_error().raw_os_error() == Some(87);
    }
    // 已退出进程可能仍有句柄被父进程持有，OpenProcess 成功并不代表仍在运行。
    // 只接受 WAIT_OBJECT_0；超时/查询失败均保守保留文件，也不混淆退出码 259。
    let exited = unsafe { WaitForSingleObject(handle, 0) } == 0;
    unsafe { CloseHandle(handle) };
    exited
}

#[cfg(not(any(unix, windows)))]
fn process_has_exited(_pid: u32) -> bool {
    false
}

/// 只清理确认已退出进程遗留的临时文件，避免删除另一实例正在写入的文件。
pub fn cleanup_stale_temp_files(dir: &Path, target_file_name: &str) {
    let prefix = format!("{}.tmp.", target_file_name);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some(name_str) = file_name.to_str() else {
            continue;
        };
        let Some(suffix) = name_str.strip_prefix(&prefix) else {
            continue;
        };
        let Some((pid, seq)) = suffix.split_once('.') else {
            continue;
        };
        let (Ok(pid), Ok(_)) = (pid.parse::<u32>(), seq.parse::<u64>()) else {
            continue;
        };
        if pid == 0 || pid == std::process::id() || !process_has_exited(pid) {
            continue;
        }
        let path = entry.path();
        if path.is_file() {
            let _ = fs::remove_file(&path);
        }
    }
}

/// 原子占用一个尚不存在的备份文件名；不限制碰撞次数，也不覆盖历史备份。
fn reserve_backup_file(path: &Path, ts: u64) -> std::io::Result<(PathBuf, fs::File)> {
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(READING_SETTINGS_FILE);

    for idx in 0_u64.. {
        let name = if idx == 0 {
            format!("{}.corrupt.{}.bak", file_name, ts)
        } else {
            format!("{}.corrupt.{}.{}.bak", file_name, ts, idx)
        };
        let candidate = path.with_file_name(name);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => return Ok((candidate, file)),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "backup names exhausted",
    ))
}

fn backup_timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 保存本次实际读取的损坏字节，不二次读取或移动源路径；仅保存流程使用。
fn backup_corrupt_snapshot(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let (backup_path, mut file) = reserve_backup_file(path, backup_timestamp())?;
    let result = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    if result.is_err() {
        let _ = fs::remove_file(&backup_path);
    } else {
        log::warn!("已备份损坏的阅读进度至 {:?}", backup_path);
    }
    result
}

/// 将已读取的损坏内容备份至唯一 .corrupt.<ts>.bak 文件并落盘，再尝试移出源路径。
/// 不做二次读取，也不因文件内容为合法 JSON Object（如字段 Schema 错配）而跳过备份。
pub fn backup_corrupt_bytes_and_remove(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    backup_corrupt_snapshot(path, bytes)?;
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err),
    }
}

/// 兼容保留的备份接口：在原文件非合法 JSON Object 时将其重命名为 .corrupt.<ts>.bak。
#[cfg(test)]
pub fn backup_corrupt_json_file(path: &Path) -> bool {
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    if let Ok(serde_json::Value::Object(_)) = serde_json::from_slice::<serde_json::Value>(&bytes) {
        return false;
    }
    let Ok((backup_path, reservation)) = reserve_backup_file(path, backup_timestamp()) else {
        return false;
    };
    drop(reservation);

    match rename_with_retry(path, &backup_path) {
        Ok(()) => {
            log::warn!("检测到损坏的配置文件，已备份至 {:?}", backup_path);
            true
        }
        Err(err) => {
            let _ = fs::remove_file(&backup_path);
            log::warn!("备份损坏的配置文件失败 ({:?}): {}", path, err);
            false
        }
    }
}

fn is_valid_progress_value(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::String(s) => !s.is_empty(),
        serde_json::Value::Number(n) => n.as_f64().is_some_and(|v| v.is_finite()),
        _ => false,
    }
}

/// 读取既有对象；只有文件不存在或损坏文件已成功备份时才允许使用空对象。
fn read_progress_object_with_backup<F>(
    path: &Path,
    recover_corrupt: bool,
    backup_fn: F,
) -> Result<serde_json::Map<String, serde_json::Value>, String>
where
    F: FnOnce(&Path, &[u8]) -> std::io::Result<()>,
{
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(serde_json::Map::new());
        }
        Err(err) => return Err(format!("读取阅读进度失败: {}", err)),
    };

    if let Ok(serde_json::Value::Object(map)) = serde_json::from_slice(&bytes) {
        return Ok(map);
    }
    if !recover_corrupt {
        return Err("阅读进度文件已损坏，已保留原文件".to_string());
    }
    backup_fn(path, &bytes)
        .map_err(|err| format!("备份损坏的阅读进度失败，已保留原文件: {}", err))?;
    Ok(serde_json::Map::new())
}

/// 读取既有对象；只有文件不存在或损坏文件已成功备份时才允许使用空对象。
fn read_progress_object(
    path: &Path,
    recover_corrupt: bool,
) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    read_progress_object_with_backup(path, recover_corrupt, backup_corrupt_snapshot)
}

/// 只读加载进度，损坏或读取失败时返回错误，不移动或修改文件。
pub fn read_reading_progress_from_file(
    path: &Path,
    book_id: &str,
) -> Result<Option<serde_json::Value>, String> {
    if book_id.is_empty() {
        return Ok(None);
    }
    let map = read_progress_object(path, false)?;
    let key = format!("{}{}", READING_PROGRESS_PREFIX, book_id);
    Ok(map.get(&key).cloned())
}

/// 将单本书籍阅读进度原子写入指定 JSON 文件（保留文件内其他既有字段）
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

    let key = format!("{}{}", READING_PROGRESS_PREFIX, book_id);
    map.insert(key, value);

    let bytes = serde_json::to_vec_pretty(&serde_json::Value::Object(map))
        .map_err(|e| format!("序列化阅读进度失败: {}", e))?;
    atomic_write_bytes(path, &bytes).map_err(|e| format!("原子写入阅读进度失败: {}", e))
}

#[cfg(not(test))]
fn reading_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("获取应用数据目录失败: {}", e))?;
    Ok(dir.join(READING_SETTINGS_FILE))
}

/// 读取指定书籍的阅读进度（使用原子存储锁避免与写入竞态）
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

/// 保存指定书籍的阅读进度（全量原子写盘，抗直接关机/强杀截断）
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

    fn make_temp_dir(label: &str) -> PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "moyu_atomic_test_{}_{}_{}",
            label,
            std::process::id(),
            ts
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_atomic_write_bytes_creates_and_overwrites_without_tmp_residue() {
        let dir = make_temp_dir("write");
        let target = dir.join("nested").join("config.json");

        atomic_write_bytes(&target, br#"{"v":1}"#).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"v":1}"#);

        atomic_write_bytes(&target, br#"{"v":2,"ok":true}"#).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"v":2,"ok":true}"#);

        let has_tmp = fs::read_dir(target.parent().unwrap())
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".tmp."));
        assert!(!has_tmp);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_cleanup_stale_temp_files_removes_only_matching_tmp_files() {
        let dir = make_temp_dir("cleanup");
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .arg("--list")
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let exited_pid = child.id();
        child.wait().unwrap();
        let stale1 = dir.join(format!("window-state.json.tmp.{}.0", exited_pid));
        let stale2 = dir.join(format!("window-state.json.tmp.{}.1", exited_pid));
        let active = dir.join(format!("window-state.json.tmp.{}.0", std::process::id()));
        let unknown = dir.join("window-state.json.tmp.unknown.0");
        let other_tmp = dir.join("other.json.tmp.123.0");
        let target = dir.join("window-state.json");

        fs::write(&stale1, b"partial").unwrap();
        fs::write(&stale2, b"partial").unwrap();
        fs::write(&active, b"in progress").unwrap();
        fs::write(&unknown, b"keep").unwrap();
        fs::write(&other_tmp, b"keep").unwrap();
        fs::write(&target, b"{}").unwrap();

        cleanup_stale_temp_files(&dir, "window-state.json");

        assert!(!stale1.exists());
        assert!(!stale2.exists());
        assert!(active.exists());
        assert!(unknown.exists());
        assert!(other_tmp.exists());
        assert!(target.exists());
        // Windows 上直到清理后才释放进程句柄，覆盖已退出但仍可 OpenProcess 的情况。
        drop(child);

        let _ = fs::remove_dir_all(&dir);
    }

    // 子进程持有 stdin 直到父测试完成清理，确定性覆盖另一个活跃实例的文件。
    #[test]
    #[ignore]
    fn temp_file_owner_process() {
        if let Ok(code) = std::env::var("MOYU_TEST_EXIT_CODE") {
            std::process::exit(code.parse().unwrap());
        }
        if std::env::var_os("MOYU_TEST_TEMP_OWNER").is_some() {
            use std::io::Read;
            let _ = std::io::stdin().read_to_end(&mut Vec::new());
        }
    }

    #[test]
    fn test_cleanup_keeps_another_live_process_temp_file() {
        let dir = make_temp_dir("active_owner");
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "atomic_store::tests::temp_file_owner_process",
            ])
            .env("MOYU_TEST_TEMP_OWNER", "1")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let path = dir.join(format!("window-state.json.tmp.{}.0", child.id()));
        fs::write(&path, b"in progress").unwrap();
        cleanup_stale_temp_files(&dir, "window-state.json");
        let preserved = path.exists();
        let still_running = child.try_wait().unwrap().is_none();
        drop(child.stdin.take());
        child.wait().unwrap();
        cleanup_stale_temp_files(&dir, "window-state.json");
        let removed_after_exit = !path.exists();
        drop(child);
        fs::remove_dir_all(dir).unwrap();
        assert!(still_running);
        assert!(preserved);
        assert!(removed_after_exit);
    }

    #[cfg(windows)]
    #[test]
    fn test_exited_process_with_exit_code_259_is_not_still_active() {
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "atomic_store::tests::temp_file_owner_process",
            ])
            .env("MOYU_TEST_EXIT_CODE", "259")
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        assert_eq!(child.wait().unwrap().code(), Some(259));
        assert!(process_has_exited(child.id()));
        drop(child);
    }

    #[test]
    fn test_backup_reservations_never_overwrite_after_100_collisions() {
        let dir = make_temp_dir("backup_collisions");
        let path = dir.join(READING_SETTINGS_FILE);
        let mut backups = Vec::new();
        for i in 0..=102 {
            let (backup, mut file) = reserve_backup_file(&path, 42).unwrap();
            let content = format!("backup {}", i);
            file.write_all(content.as_bytes()).unwrap();
            drop(file);
            backups.push((backup, content));
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 103);
        for (path, content) in backups {
            assert_eq!(fs::read_to_string(path).unwrap(), content);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn test_corrupt_read_has_no_disk_side_effects() {
        let dir = make_temp_dir("readonly_corrupt");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, b"{broken").unwrap();
        assert!(read_reading_progress_from_file(&path, "book").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{broken");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        // 备份严格保存调用者读到的字节，不再次读取或移动可能已被其他实例修复的路径。
        fs::write(&path, br#"{"progress_book":123}"#).unwrap();
        backup_corrupt_snapshot(&path, b"{broken").unwrap();
        assert_eq!(fs::read(&path).unwrap(), br#"{"progress_book":123}"#);
        let backup = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .find(|entry| entry.file_name().to_string_lossy().contains(".corrupt."))
            .unwrap();
        assert_eq!(fs::read(backup.path()).unwrap(), b"{broken");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn test_reading_progress_propagates_io_errors() {
        let dir = make_temp_dir("read_error");
        // 目录不能作为 JSON 文件读取，且不得被当成缺省空配置。
        assert!(read_reading_progress_from_file(&dir, "book").is_err());
        assert!(write_reading_progress_to_file(&dir, "book", serde_json::json!(100)).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn test_unreadable_progress_file_is_never_overwritten() {
        use std::os::unix::fs::PermissionsExt;
        let dir = make_temp_dir("unreadable");
        let path = dir.join(READING_SETTINGS_FILE);
        let original = br#"{"progress_old_book":777,"custom_key":"preserve"}"#;
        fs::write(&path, original).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o200)).unwrap();
        if fs::read(&path).is_ok() {
            // root 可绕过 Unix 权限，无法在该环境模拟拒绝读取。
            fs::remove_dir_all(dir).unwrap();
            return;
        }
        let loaded = read_reading_progress_from_file(&path, "old_book");
        let saved = write_reading_progress_to_file(&path, "new_book", serde_json::json!(100));
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let actual = fs::read(&path).unwrap();
        fs::remove_dir_all(dir).unwrap();
        assert!(loaded.is_err());
        assert!(saved.is_err());
        assert_eq!(actual, original);
    }

    #[cfg(windows)]
    #[test]
    fn test_unreadable_progress_file_is_never_overwritten() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = make_temp_dir("unreadable");
        let path = dir.join(READING_SETTINGS_FILE);
        let original = br#"{"progress_old_book":777,"custom_key":"preserve"}"#;
        fs::write(&path, original).unwrap();
        // 允许写入/删除共享，但不允许读取：重现读取失败而替换文件仍可成功的场景。
        let guard = OpenOptions::new()
            .write(true)
            .share_mode(0x2 | 0x4)
            .open(&path)
            .unwrap();
        assert!(fs::read(&path).is_err());
        let loaded = read_reading_progress_from_file(&path, "old_book");
        let saved = write_reading_progress_to_file(&path, "new_book", serde_json::json!(100));
        drop(guard);
        let actual = fs::read(&path).unwrap();
        fs::remove_dir_all(dir).unwrap();
        assert!(loaded.is_err());
        assert!(saved.is_err());
        assert_eq!(actual, original);
    }

    #[cfg(unix)]
    #[test]
    fn test_failed_corrupt_backup_propagates_error_and_preserves_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = make_temp_dir("backup_error");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, b"{broken").unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o500)).unwrap();
        let probe = dir.join("permission_probe");
        if fs::write(&probe, b"").is_ok() {
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
            fs::remove_dir_all(dir).unwrap();
            return;
        }
        let loaded = read_reading_progress_from_file(&path, "book");
        let saved = write_reading_progress_to_file(&path, "book", serde_json::json!(100));
        let original = fs::read(&path).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        fs::remove_dir_all(dir).unwrap();
        assert!(loaded.is_err());
        assert!(saved.is_err());
        assert_eq!(original, b"{broken");
    }

    #[cfg(windows)]
    #[test]
    fn test_failed_corrupt_backup_propagates_error_and_preserves_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = make_temp_dir("backup_error");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, b"{broken").unwrap();
        // 允许读取但禁止删除共享，原文件不可被重命名或替换。
        let guard = OpenOptions::new()
            .read(true)
            .share_mode(0x1 | 0x2)
            .open(&path)
            .unwrap();
        assert!(!backup_corrupt_json_file(&path));
        let loaded = read_reading_progress_from_file(&path, "book");
        let saved = write_reading_progress_to_file(&path, "book", serde_json::json!(100));
        drop(guard);
        let original = fs::read(&path).unwrap();
        fs::remove_dir_all(dir).unwrap();
        assert!(loaded.is_err());
        assert!(saved.is_err());
        assert_eq!(original, b"{broken");
    }

    #[test]
    fn test_reading_progress_atomic_roundtrip_preserves_other_keys_and_recovers_corrupt_file() {
        let dir = make_temp_dir("progress");
        let path = dir.join(READING_SETTINGS_FILE);

        fs::write(&path, r#"{"progress_bookA":120,"custom_key":"keep"}"#).unwrap();

        assert_eq!(
            read_reading_progress_from_file(&path, "bookA").unwrap(),
            Some(serde_json::json!(120))
        );
        assert_eq!(
            read_reading_progress_from_file(&path, "missing").unwrap(),
            None
        );

        write_reading_progress_to_file(&path, "bookB", serde_json::json!("epubcfi(/6/4)")).unwrap();

        let parsed: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(parsed["progress_bookA"], serde_json::json!(120));
        assert_eq!(parsed["progress_bookB"], serde_json::json!("epubcfi(/6/4)"));
        assert_eq!(parsed["custom_key"], serde_json::json!("keep"));

        // 读取只报错，保存时才备份损坏字节并安全重建。
        fs::write(&path, "{broken").unwrap();
        assert!(read_reading_progress_from_file(&path, "bookA").is_err());
        write_reading_progress_to_file(&path, "bookC", serde_json::json!(0)).unwrap();
        let has_bak = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".corrupt."));
        assert!(has_bak);

        assert_eq!(
            read_reading_progress_from_file(&path, "bookC").unwrap(),
            Some(serde_json::json!(0))
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_backup_snapshot_failure_aborts_write_and_leaves_no_bak() {
        let dir = make_temp_dir("backup_abort");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, b"{broken").unwrap();

        let res = read_progress_object_with_backup(&path, true, |_p, _bytes| {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "simulated backup error",
            ))
        });

        assert!(res.is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{broken");
        let has_bak = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".corrupt."));
        assert!(!has_bak);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_write_reading_progress_rejects_null_and_invalid_values() {
        let dir = make_temp_dir("invalid_val");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, r#"{"progress_bookA":420}"#).unwrap();

        for invalid in [
            serde_json::Value::Null,
            serde_json::json!(""),
            serde_json::json!(true),
            serde_json::json!({}),
        ] {
            assert!(write_reading_progress_to_file(&path, "bookA", invalid).is_err());
        }

        assert_eq!(
            read_reading_progress_from_file(&path, "bookA").unwrap(),
            Some(serde_json::json!(420))
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_reading_progress_store_offloads_to_worker_thread_and_serializes_concurrent_writes() {
        let dir = make_temp_dir("async_concurrent");
        let path = dir.join(READING_SETTINGS_FILE);
        fs::write(&path, r#"{"custom_key":"preserve"}"#).unwrap();

        let store = Arc::new(ReadingProgressStore::default());
        let caller_thread = std::thread::current().id();

        tauri::async_runtime::block_on(async {
            let worker_thread = store
                .run_blocking_with_lock("lock err", "join err", || Ok(std::thread::current().id()))
                .await
                .unwrap();
            assert_ne!(
                worker_thread, caller_thread,
                "ReadingProgressStore work must run on a spawn_blocking worker thread, not the caller thread"
            );

            let book_count = 12_usize;
            let mut handles = Vec::with_capacity(book_count * 2);
            for i in 0..book_count {
                let store_write = Arc::clone(&store);
                let path_write = path.clone();
                handles.push(tauri::async_runtime::spawn(async move {
                    store_write
                        .save_to_path(path_write, format!("book_{i}"), serde_json::json!(i * 100))
                        .await
                }));

                let store_read = Arc::clone(&store);
                let path_read = path.clone();
                handles.push(tauri::async_runtime::spawn(async move {
                    let _ = store_read
                        .load_from_path(path_read, format!("book_{i}"))
                        .await?;
                    Ok(())
                }));
            }

            for handle in handles {
                handle.await.unwrap().unwrap();
            }

            for i in 0..book_count {
                let loaded = store
                    .load_from_path(path.clone(), format!("book_{i}"))
                    .await
                    .unwrap();
                assert_eq!(loaded, Some(serde_json::json!(i * 100)));
            }
        });

        let parsed: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(parsed["custom_key"], serde_json::json!("preserve"));
        for i in 0..12_usize {
            assert_eq!(parsed[format!("progress_book_{i}")], serde_json::json!(i * 100));
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
