use epub_builder::{EpubBuilder, EpubContent, ReferenceType, ZipLibrary};
#[cfg(not(test))]
use tauri::Manager;

#[cfg_attr(test, allow(dead_code))]
mod atomic_store;
#[cfg_attr(test, allow(dead_code))]
mod audio_export;
#[cfg(not(test))]
mod serial;
#[cfg_attr(any(test, not(target_os = "windows")), allow(dead_code))]
mod webview_cleanup;
#[cfg_attr(test, allow(dead_code))]
mod window_state;
#[cfg(not(test))]
use atomic_store::{load_reading_progress, save_reading_progress, ReadingProgressStore};
#[cfg(not(test))]
use audio_export::{write_morse_mp3_file, write_morse_wav_file, MorsePulse};
#[cfg(not(test))]
use serial::{
    connect_serial_port, disconnect_serial_port, get_serial_status, spawn_serial_monitor,
    SerialManagerState,
};
#[cfg(not(test))]
use webview_cleanup::{spawn_delayed_webview_cleanup, WebviewCleanupState};
#[cfg(not(test))]
use window_state::{
    get_remember_window_state, handle_app_exit, is_main_window_maximized,
    set_remember_window_state, set_window_theme_background, setup_main_window, show_main_window,
    toggle_main_window_maximize, uncloak_main_window, WindowStateManager,
};

fn generate_epub_blocking(
    title: String,
    chapters: Vec<String>,
    save_path: Option<String>,
) -> Result<Vec<u8>, String> {
    let mut builder = EpubBuilder::new(ZipLibrary::new().map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    
    builder.metadata("author", "MoYu")
        .map_err(|e| e.to_string())?;
    builder.metadata("title", &title)
        .map_err(|e| e.to_string())?;

    let css_content = r#"body {
    margin: 1.5em;
    padding: 0;
    background-color: #ffffff;
    color: #111111;
    font-family: 'Cascadia Mono', 'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, monospace;
}
.telegram-content {
    line-height: 1.8;
    word-break: break-all;
    white-space: pre-wrap;
}"#;
    builder.stylesheet(css_content.as_bytes())
        .map_err(|e| e.to_string())?;

    for (i, content) in chapters.iter().enumerate() {
        let chapter_html = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8"/>
<title></title>
<link rel="stylesheet" type="text/css" href="stylesheet.css"/>
</head>
<body>
{}
</body>
</html>"#,
            content
        );
        
        builder.add_content(
            EpubContent::new(format!("chapter_{}.xhtml", i), chapter_html.as_bytes())
                .title(format!("Page {}", i + 1))
                .reftype(ReferenceType::Text)
        ).map_err(|e| e.to_string())?;
    }

    let mut out = Vec::new();
    builder.generate(&mut out).map_err(|e| e.to_string())?;
    if let Some(path) = save_path {
        std::fs::write(&path, &out).map_err(|e| e.to_string())?;
        return Ok(Vec::new());
    }
    Ok(out)
}

async fn generate_epub_async(
    title: String,
    chapters: Vec<String>,
    save_path: Option<String>,
) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || generate_epub_blocking(title, chapters, save_path))
        .await
        .map_err(|e| format!("EPUB generation worker panicked: {e}"))?
}

#[cfg(not(test))]
#[tauri::command]
async fn generate_epub(
    title: String,
    chapters: Vec<String>,
    save_path: Option<String>,
) -> Result<Vec<u8>, String> {
    generate_epub_async(title, chapters, save_path).await
}

async fn save_companion_text_async(path: String, content: String) -> Result<(), String> {
    let lower = path.to_ascii_lowercase();
    if !lower.ends_with(".lrc") && !lower.ends_with(".txt") {
        return Err("Only .lrc or .txt companion files are allowed".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Companion text save worker panicked: {e}"))?
}

#[cfg(not(test))]
#[tauri::command]
async fn save_companion_text(path: String, content: String) -> Result<(), String> {
    save_companion_text_async(path, content).await
}

/// 异步后台流式导出莫尔斯 16-bit PCM WAV 音频文件
#[cfg(not(test))]
#[tauri::command]
async fn export_morse_wav(
    path: String,
    pulses: Vec<MorsePulse>,
    freq: f64,
    sample_rate: u32,
    total_duration_ms: f64,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_morse_wav_file(&path, &pulses, freq, sample_rate, total_duration_ms)
    })
    .await
    .map_err(|e| format!("WAV export worker panicked: {e}"))?
}

/// 异步后台流式导出莫尔斯单声道 MP3 音频文件
#[cfg(not(test))]
#[tauri::command]
async fn export_morse_mp3(
    path: String,
    pulses: Vec<MorsePulse>,
    freq: f64,
    sample_rate: u32,
    total_duration_ms: f64,
    bitrate_kbps: Option<u16>,
) -> Result<(), String> {
    let bitrate = bitrate_kbps.unwrap_or(96);
    tauri::async_runtime::spawn_blocking(move || {
        write_morse_mp3_file(&path, &pulses, freq, sample_rate, total_duration_ms, bitrate)
    })
    .await
    .map_err(|e| format!("MP3 export worker panicked: {e}"))?
}

#[cfg(not(test))]
#[tauri::command]
fn toggle_devtools(window: tauri::WebviewWindow) {
    if window.is_devtools_open() {
        window.close_devtools();
    } else {
        window.open_devtools();
    }
}

#[cfg(not(test))]
pub fn run() {
    let serial_state = SerialManagerState::default();
    let window_state = WindowStateManager::default();
    let reading_progress_store = ReadingProgressStore::default();
    let webview_cleanup_state = WebviewCleanupState::default();

    let builder = tauri::Builder::default()
        .manage(serial_state)
        .manage(window_state)
        .manage(reading_progress_store)
        .manage(webview_cleanup_state)
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            generate_epub,
            save_companion_text,
            export_morse_wav,
            export_morse_mp3,
            toggle_devtools,
            get_serial_status,
            connect_serial_port,
            disconnect_serial_port,
            get_remember_window_state,
            set_remember_window_state,
            is_main_window_maximized,
            toggle_main_window_maximize,
            show_main_window,
            uncloak_main_window,
            set_window_theme_background,
            load_reading_progress,
            save_reading_progress
        ]);

    let app = builder
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // 恢复窗口几何位置与最大化状态后统一显示窗口，避免冷启动闪屏
            setup_main_window(app);

            let state = app.state::<SerialManagerState>();
            spawn_serial_monitor(app.handle().clone(), &state);

            // 启动后延迟在后台按白名单清理 WebView 缓存（含旧版 com.moyu.app 残留）
            spawn_delayed_webview_cleanup(app.handle().clone());

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            app_handle.state::<WebviewCleanupState>().cancel();
            handle_app_exit(app_handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::Future;
    use std::path::PathBuf;
    use std::pin::Pin;
    use std::task::{Context, Poll, RawWaker, RawWakerVTable, Waker};
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "moyu_lib_test_{}_{}_{}",
            label,
            std::process::id(),
            ts
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn noop_waker() -> Waker {
        unsafe fn clone(_: *const ()) -> RawWaker {
            RawWaker::new(std::ptr::null(), &VTABLE)
        }
        unsafe fn wake(_: *const ()) {}
        unsafe fn wake_by_ref(_: *const ()) {}
        unsafe fn drop(_: *const ()) {}
        static VTABLE: RawWakerVTable = RawWakerVTable::new(clone, wake, wake_by_ref, drop);
        unsafe { Waker::from_raw(RawWaker::new(std::ptr::null(), &VTABLE)) }
    }

    fn build_sample_chapters(count: usize) -> Vec<String> {
        let group = "12345 67890 ABCDE FGHIJ KLMNO PQRST UVWXY Z1234 ";
        let body = group.repeat(40);
        (0..count)
            .map(|i| format!(r#"<p class="telegram-content">Page {} {}</p>"#, i + 1, body))
            .collect()
    }

    #[test]
    fn test_generate_epub_async_writes_file_and_returns_bytes() {
        let dir = make_temp_dir("epub_async");
        let chapters = build_sample_chapters(3);
        let out_path = dir.join("sample.epub");

        tauri::async_runtime::block_on(async {
            let bytes = generate_epub_async("Test Book".to_string(), chapters.clone(), None)
                .await
                .unwrap();
            assert!(bytes.starts_with(b"PK"), "EPUB output must be a valid ZIP archive");

            let empty = generate_epub_async(
                "Test Book".to_string(),
                chapters,
                Some(out_path.to_string_lossy().into_owned()),
            )
            .await
            .unwrap();
            assert!(empty.is_empty());
        });

        let written = std::fs::read(&out_path).unwrap();
        assert!(written.starts_with(b"PK"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_save_companion_text_async_validates_extension_and_writes() {
        let dir = make_temp_dir("companion_async");
        let lrc_path = dir.join("practice.LRC");
        let txt_path = dir.join("notes.txt");
        let bad_path = dir.join("forbidden.exe");

        tauri::async_runtime::block_on(async {
            save_companion_text_async(
                lrc_path.to_string_lossy().into_owned(),
                "[00:00.00]CQ CQ".to_string(),
            )
            .await
            .unwrap();

            save_companion_text_async(
                txt_path.to_string_lossy().into_owned(),
                "hello".to_string(),
            )
            .await
            .unwrap();

            let err = save_companion_text_async(
                bad_path.to_string_lossy().into_owned(),
                "nope".to_string(),
            )
            .await
            .unwrap_err();
            assert_eq!(err, "Only .lrc or .txt companion files are allowed");
        });

        assert_eq!(std::fs::read_to_string(&lrc_path).unwrap(), "[00:00.00]CQ CQ");
        assert_eq!(std::fs::read_to_string(&txt_path).unwrap(), "hello");
        assert!(!bad_path.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Repeatable before-and-after benchmark measuring caller-thread blocking time for:
    /// 1) save_reading_progress with simulated 50ms disk latency
    /// 2) generate_epub with a 150-chapter payload
    ///
    /// Run with: `cargo test -- --ignored benchmark_main_thread_blocking --nocapture`
    #[test]
    #[ignore]
    fn benchmark_main_thread_blocking() {
        let dir = make_temp_dir("benchmark");
        let progress_path = dir.join(atomic_store::READING_SETTINGS_FILE);
        let epub_path = dir.join("bench.epub");
        let simulated_disk_latency = Duration::from_millis(50);
        let chapters = build_sample_chapters(150);

        // 1. Reading progress: BEFORE (synchronous on caller thread)
        let sync_progress_start = Instant::now();
        std::thread::sleep(simulated_disk_latency);
        atomic_store::write_reading_progress_to_file(
            &progress_path,
            "bench_sync",
            serde_json::json!(1234),
        )
        .unwrap();
        let sync_progress_main_thread = sync_progress_start.elapsed();

        // 1. Reading progress: AFTER (async spawn_blocking dispatch overhead on caller thread)
        let store = atomic_store::ReadingProgressStore::default();
        let (async_progress_dispatch, async_progress_total) = tauri::async_runtime::block_on(async {
            let path_clone = progress_path.clone();
            let mut fut = Box::pin(store.run_blocking_with_lock(
                "获取阅读进度写入锁失败",
                "阅读进度保存任务异常中断",
                move || {
                    std::thread::sleep(simulated_disk_latency);
                    atomic_store::write_reading_progress_to_file(
                        &path_clone,
                        "bench_async",
                        serde_json::json!(5678),
                    )
                },
            ));
            let waker = noop_waker();
            let mut cx = Context::from_waker(&waker);
            let dispatch_start = Instant::now();
            let first_poll = Pin::as_mut(&mut fut).poll(&mut cx);
            let dispatch_elapsed = dispatch_start.elapsed();
            assert!(
                matches!(first_poll, Poll::Pending),
                "Expected async save_reading_progress to yield immediately to worker thread"
            );
            fut.await.unwrap();
            (dispatch_elapsed, dispatch_start.elapsed())
        });

        // 2. EPUB generation: BEFORE (synchronous on caller thread)
        let sync_epub_start = Instant::now();
        generate_epub_blocking(
            "Benchmark Book".to_string(),
            chapters.clone(),
            Some(epub_path.to_string_lossy().into_owned()),
        )
        .unwrap();
        let sync_epub_main_thread = sync_epub_start.elapsed();

        // 2. EPUB generation: AFTER (async spawn_blocking dispatch overhead on caller thread)
        let (async_epub_dispatch, async_epub_total) = tauri::async_runtime::block_on(async {
            let mut fut = Box::pin(generate_epub_async(
                "Benchmark Book".to_string(),
                chapters,
                Some(epub_path.to_string_lossy().into_owned()),
            ));
            let waker = noop_waker();
            let mut cx = Context::from_waker(&waker);
            let dispatch_start = Instant::now();
            let first_poll = Pin::as_mut(&mut fut).poll(&mut cx);
            let dispatch_elapsed = dispatch_start.elapsed();
            assert!(
                matches!(first_poll, Poll::Pending),
                "Expected async generate_epub to yield immediately to worker thread"
            );
            fut.await.unwrap();
            (dispatch_elapsed, dispatch_start.elapsed())
        });

        println!(
            "[benchmark] save_reading_progress (50ms simulated disk latency): before_main_thread={:?}, after_main_thread_dispatch={:?}, after_total={:?}",
            sync_progress_main_thread, async_progress_dispatch, async_progress_total
        );
        println!(
            "[benchmark] generate_epub (150 chapters): before_main_thread={:?}, after_main_thread_dispatch={:?}, after_total={:?}",
            sync_epub_main_thread, async_epub_dispatch, async_epub_total
        );

        assert!(
            async_progress_dispatch < Duration::from_millis(5),
            "Expected sub-5ms main-thread dispatch for save_reading_progress, got {:?}",
            async_progress_dispatch
        );
        assert!(
            async_epub_dispatch < Duration::from_millis(5),
            "Expected sub-5ms main-thread dispatch for generate_epub, got {:?}",
            async_epub_dispatch
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
