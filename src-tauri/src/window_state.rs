use serde::{Deserialize, Serialize};
use std::path::Path;
#[cfg(not(test))]
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex};
#[cfg(not(test))]
use std::time::Duration;
#[cfg(not(test))]
use tauri::{
    window::Color, AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, Position, Size,
    State, Theme, WebviewWindow, WindowEvent,
};

/// 独立窗口状态配置文件名（全量原子写盘，与阅读进度隔离）
pub const WINDOW_STATE_FILE: &str = "window-state.json";
/// 旧版共享配置文件名（仅用于首次启动一次性只读迁移）
pub const SETTINGS_STORE_FILE: &str = crate::atomic_store::READING_SETTINGS_FILE;
/// 旧版配置开关键名与窗口快照键名
pub const KEY_REMEMBER_WINDOW_STATE: &str = "pref_remember_window_state";
pub const KEY_WINDOW_STATE: &str = "window_state";

const DEFAULT_LOGICAL_WIDTH: f64 = 1010.0;
const DEFAULT_LOGICAL_HEIGHT: f64 = 680.0;

const MIN_VALID_WIDTH: u32 = 400;
const MIN_VALID_HEIGHT: u32 = 300;
const MAX_VALID_WIDTH: u32 = 16_384;
const MAX_VALID_HEIGHT: u32 = 16_384;
const MIN_VALID_SCALE_FACTOR: f64 = 0.25;
const MAX_VALID_SCALE_FACTOR: f64 = 8.0;

const WORK_AREA_FULL_TOLERANCE: u32 = 24;
const MIN_VISIBLE_OVERLAP_WIDTH: i64 = 120;
const MIN_VISIBLE_OVERLAP_HEIGHT: i64 = 48;

const SAVE_DEBOUNCE_MS: u64 = 500;
#[cfg(debug_assertions)]
const REVEAL_FALLBACK_TIMEOUT_MS: u64 = 15_000;
#[cfg(not(debug_assertions))]
const REVEAL_FALLBACK_TIMEOUT_MS: u64 = 6_000;
#[cfg(target_os = "windows")]
const UNCLOAK_FALLBACK_TIMEOUT_MS: u64 = 250;

fn default_remember_enabled() -> bool {
    true
}

fn is_valid_scale_factor(scale: f64) -> bool {
    scale.is_finite() && (MIN_VALID_SCALE_FACTOR..=MAX_VALID_SCALE_FACTOR).contains(&scale)
}

/// 独立存储于 window-state.json 的窗口配置与状态
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WindowStateFile {
    #[serde(default = "default_remember_enabled")]
    pub remember_window_state: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_state: Option<PersistedWindowState>,
}

/// 持久化存储的窗口几何与最大化状态（物理像素）
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PersistedWindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale_factor: Option<f64>,
}

impl PersistedWindowState {
    pub fn is_valid_dimensions(&self) -> bool {
        (MIN_VALID_WIDTH..=MAX_VALID_WIDTH).contains(&self.width)
            && (MIN_VALID_HEIGHT..=MAX_VALID_HEIGHT).contains(&self.height)
            && self.scale_factor.map_or(true, is_valid_scale_factor)
    }
}

/// 显示器工作区矩形（物理像素）
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MonitorWorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

#[cfg(not(test))]
impl MonitorWorkArea {
    fn from_monitor(monitor: &Monitor) -> Self {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        Self {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
            scale_factor: if is_valid_scale_factor(scale) {
                scale
            } else {
                1.0
            },
        }
    }
}

/// 启动时解析出的最终窗口放置策略
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RestoredPlacement {
    Positioned {
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        maximized: bool,
    },
    CenteredFallback {
        width: u32,
        height: u32,
        maximized: bool,
    },
}

/// 运行期窗口状态采样输入（纯函数输入，便于单测）
#[derive(Clone, Debug, PartialEq)]
pub struct LiveWindowSample {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
    pub minimized: bool,
    pub fullscreen: bool,
    pub scale_factor: Option<f64>,
    pub monitor_work_area: Option<MonitorWorkArea>,
}

/// 紧凑的窗口运行期状态（收敛所有生命周期标志与快照）
struct WindowRuntimeState {
    enabled: bool,
    shown: bool,
    events_ready: bool,
    uncloaked: bool,
    restoring_geometry: bool,
    shutting_down: bool,
    closed_flushed: bool,
    snapshot: Option<PersistedWindowState>,
}

impl Default for WindowRuntimeState {
    fn default() -> Self {
        Self {
            enabled: true,
            shown: false,
            events_ready: false,
            uncloaked: false,
            restoring_geometry: false,
            shutting_down: false,
            closed_flushed: false,
            snapshot: None,
        }
    }
}

/// 全局窗口状态管理器（由 Tauri State 托管）
#[derive(Default)]
pub struct WindowStateManager {
    inner: Arc<Mutex<WindowRuntimeState>>,
    /// 串行化磁盘写入，避免防抖线程与关闭/开关切换产生竞态
    persist_lock: Arc<Mutex<()>>,
    /// 容量为 1 的非阻塞防抖信号通道
    save_tx: Mutex<Option<mpsc::SyncSender<()>>>,
}

#[cfg(not(test))]
struct RestoringGeometryGuard {
    inner: Arc<Mutex<WindowRuntimeState>>,
}

#[cfg(not(test))]
impl RestoringGeometryGuard {
    fn try_acquire(inner: &Arc<Mutex<WindowRuntimeState>>) -> Option<Self> {
        let mut st = inner.lock().ok()?;
        if st.restoring_geometry {
            return None;
        }
        st.restoring_geometry = true;
        drop(st);
        Some(Self {
            inner: Arc::clone(inner),
        })
    }
}

#[cfg(not(test))]
impl Drop for RestoringGeometryGuard {
    fn drop(&mut self) {
        if let Ok(mut st) = self.inner.lock() {
            st.restoring_geometry = false;
        }
    }
}

impl WindowStateManager {
    fn with_state<R>(&self, f: impl FnOnce(&mut WindowRuntimeState) -> R) -> Option<R> {
        self.inner.lock().ok().map(|mut st| f(&mut st))
    }

    fn get_snapshot(&self) -> Option<PersistedWindowState> {
        self.inner.lock().ok().and_then(|st| st.snapshot.clone())
    }

    fn set_snapshot(&self, next: Option<PersistedWindowState>) {
        self.with_state(|st| st.snapshot = next);
    }

    fn is_enabled(&self) -> bool {
        self.inner.lock().map(|st| st.enabled).unwrap_or(true)
    }

    fn should_sample_events(&self) -> bool {
        self.inner
            .lock()
            .map(|st| st.events_ready && st.enabled && !st.restoring_geometry && !st.shutting_down)
            .unwrap_or(false)
    }

    fn mark_shown_once(&self) -> bool {
        self.with_state(|st| {
            let first = !st.shown;
            st.shown = true;
            first
        })
        .unwrap_or(false)
    }

    fn mark_uncloaked_once(&self) -> bool {
        self.with_state(|st| {
            let first = !st.uncloaked;
            st.uncloaked = true;
            first
        })
        .unwrap_or(false)
    }

    #[cfg(not(test))]
    fn ensure_debounce_worker(&self, app_handle: AppHandle) {
        let Ok(mut tx_guard) = self.save_tx.lock() else {
            return;
        };
        if tx_guard.is_some() {
            return;
        }
        let (tx, rx) = mpsc::sync_channel::<()>(1);
        *tx_guard = Some(tx);
        drop(tx_guard);

        let inner = Arc::clone(&self.inner);
        let persist_lock = Arc::clone(&self.persist_lock);

        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                loop {
                    match rx.recv_timeout(Duration::from_millis(SAVE_DEBOUNCE_MS)) {
                        Ok(()) => continue,
                        Err(mpsc::RecvTimeoutError::Timeout) => break,
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
                let stop = inner
                    .lock()
                    .map(|st| st.shutting_down || st.closed_flushed)
                    .unwrap_or(true);
                if stop {
                    return;
                }
                flush_snapshot(&app_handle, &inner, &persist_lock, false);
            }
        });
    }

    fn schedule_debounced_save(&self) {
        let can_schedule = self
            .inner
            .lock()
            .map(|st| st.enabled && !st.shutting_down)
            .unwrap_or(false);
        if !can_schedule {
            return;
        }
        if let Ok(guard) = self.save_tx.lock() {
            if let Some(tx) = guard.as_ref() {
                let _ = tx.try_send(());
            }
        }
    }
}

/// 纯函数：判断窗口宽高是否已几乎占满目标显示器工作区（物理像素）
pub fn is_covering_work_area(width: u32, height: u32, area: &MonitorWorkArea) -> bool {
    area.width > 0
        && area.height > 0
        && width >= area.width.saturating_sub(WORK_AREA_FULL_TOLERANCE)
        && height >= area.height.saturating_sub(WORK_AREA_FULL_TOLERANCE)
}

#[cfg(not(test))]
fn is_sample_covering(sample: &LiveWindowSample) -> bool {
    sample
        .monitor_work_area
        .as_ref()
        .is_some_and(|area| is_covering_work_area(sample.width, sample.height, area))
}

/// 纯函数：合并实时窗口采样与已有快照
pub fn merge_window_snapshot(
    prev: Option<&PersistedWindowState>,
    sample: &LiveWindowSample,
) -> Option<PersistedWindowState> {
    if sample.minimized || sample.fullscreen {
        return prev.cloned();
    }

    if sample.maximized {
        return prev
            .filter(|existing| existing.is_valid_dimensions())
            .map(|existing| PersistedWindowState {
                maximized: true,
                ..existing.clone()
            });
    }

    if !(MIN_VALID_WIDTH..=MAX_VALID_WIDTH).contains(&sample.width)
        || !(MIN_VALID_HEIGHT..=MAX_VALID_HEIGHT).contains(&sample.height)
    {
        return prev.cloned();
    }

    // 最大化退出瞬态或 DPI 变化丢标志后尺寸仍占满工作区时，保护原有普通小窗口几何
    if let (Some(existing), Some(area)) = (prev, sample.monitor_work_area.as_ref()) {
        if existing.maximized
            && existing.is_valid_dimensions()
            && is_covering_work_area(sample.width, sample.height, area)
        {
            return Some(PersistedWindowState {
                maximized: false,
                ..existing.clone()
            });
        }
    }

    Some(PersistedWindowState {
        x: sample.x,
        y: sample.y,
        width: sample.width,
        height: sample.height,
        maximized: false,
        scale_factor: sample.scale_factor.filter(|&s| is_valid_scale_factor(s)),
    })
}

fn compute_intersection(
    ax: i32,
    ay: i32,
    aw: u32,
    ah: u32,
    area: &MonitorWorkArea,
) -> (i64, i64, i64) {
    let overlap_w = ((i64::from(ax) + i64::from(aw))
        .min(i64::from(area.x) + i64::from(area.width))
        - i64::from(ax).max(i64::from(area.x)))
    .max(0);
    let overlap_h = ((i64::from(ay) + i64::from(ah))
        .min(i64::from(area.y) + i64::from(area.height))
        - i64::from(ay).max(i64::from(area.y)))
    .max(0);
    (overlap_w, overlap_h, overlap_w * overlap_h)
}

fn default_physical_size_for_scale(scale_factor: f64) -> (u32, u32) {
    let scale = if is_valid_scale_factor(scale_factor) {
        scale_factor
    } else {
        1.0
    };
    (
        (DEFAULT_LOGICAL_WIDTH * scale).round() as u32,
        (DEFAULT_LOGICAL_HEIGHT * scale).round() as u32,
    )
}

/// 纯函数：计算窗口在目标显示器工作区内居中放置的物理坐标与宽高
fn centered_geometry_in_area(
    area: &MonitorWorkArea,
    desired_width: u32,
    desired_height: u32,
) -> (i32, i32, u32, u32) {
    let width = desired_width
        .min(area.width)
        .max(MIN_VALID_WIDTH.min(area.width));
    let height = desired_height
        .min(area.height)
        .max(MIN_VALID_HEIGHT.min(area.height));
    let x = area.x + ((area.width as i32 - width as i32) / 2);
    let y = area.y + ((area.height as i32 - height as i32) / 2);
    (x, y, width, height)
}

/// 纯函数：根据当前显示器列表校验并计算恢复后的安全窗口位置（含多屏、跨 DPI、副屏断开回退与钳位）
pub fn resolve_restored_geometry(
    saved: &PersistedWindowState,
    monitors: &[MonitorWorkArea],
    primary: Option<MonitorWorkArea>,
) -> Option<RestoredPlacement> {
    if !saved.is_valid_dimensions() {
        return None;
    }

    let req_w = MIN_VISIBLE_OVERLAP_WIDTH.min(i64::from(saved.width));
    let req_h = MIN_VISIBLE_OVERLAP_HEIGHT.min(i64::from(saved.height));

    let best_monitor = monitors
        .iter()
        .filter_map(|monitor| {
            let (ow, oh, area) =
                compute_intersection(saved.x, saved.y, saved.width, saved.height, monitor);
            (ow >= req_w && oh >= req_h).then_some((area, *monitor))
        })
        .max_by_key(|(area, _)| *area)
        .map(|(_, monitor)| monitor);

    if let Some(monitor) = best_monitor {
        // 旧污染快照自愈：最大化且普通尺寸占满工作区时重置为居中默认尺寸
        if saved.maximized && is_covering_work_area(saved.width, saved.height, &monitor) {
            let (dw, dh) = default_physical_size_for_scale(monitor.scale_factor);
            let (cx, cy, cw, ch) = centered_geometry_in_area(&monitor, dw, dh);
            return Some(RestoredPlacement::Positioned {
                x: cx,
                y: cy,
                width: cw,
                height: ch,
                maximized: true,
            });
        }

        let width = saved
            .width
            .min(monitor.width)
            .max(MIN_VALID_WIDTH.min(monitor.width));
        let height = saved
            .height
            .min(monitor.height)
            .max(MIN_VALID_HEIGHT.min(monitor.height));
        let min_x = monitor.x - width as i32 + req_w as i32;
        let max_x = monitor.x + monitor.width as i32 - req_w as i32;
        let x = saved.x.clamp(min_x.min(max_x), min_x.max(max_x));
        let min_y = monitor.y;
        let max_y = monitor.y + monitor.height as i32 - req_h as i32;
        let y = saved.y.clamp(min_y, min_y.max(max_y));

        return Some(RestoredPlacement::Positioned {
            x,
            y,
            width,
            height,
            maximized: saved.maximized,
        });
    }

    // 所有已保存位置均不可见（如断开外接副屏），按目标 DPI 换算并居中回退
    let (width, height) = match primary.or_else(|| monitors.first().copied()) {
        Some(target) => {
            let (mut dw, mut dh) = (saved.width, saved.height);
            if let Some(saved_scale) = saved.scale_factor {
                if is_valid_scale_factor(saved_scale)
                    && is_valid_scale_factor(target.scale_factor)
                    && (target.scale_factor - saved_scale).abs() > f64::EPSILON
                {
                    let ratio = target.scale_factor / saved_scale;
                    dw = (f64::from(saved.width) * ratio).round().max(1.0) as u32;
                    dh = (f64::from(saved.height) * ratio).round().max(1.0) as u32;
                }
            }
            if saved.maximized && is_covering_work_area(dw, dh, &target) {
                (dw, dh) = default_physical_size_for_scale(target.scale_factor);
            }
            (
                dw.min(target.width).max(MIN_VALID_WIDTH.min(target.width)),
                dh.min(target.height)
                    .max(MIN_VALID_HEIGHT.min(target.height)),
            )
        }
        None => (saved.width, saved.height),
    };

    Some(RestoredPlacement::CenteredFallback {
        width,
        height,
        maximized: saved.maximized,
    })
}

/// 原子写入 window-state.json（复用 atomic_store::atomic_write_bytes）
pub fn save_window_state_file(
    path: &Path,
    enabled: bool,
    window_state: Option<&PersistedWindowState>,
) -> Result<(), String> {
    let payload = WindowStateFile {
        remember_window_state: enabled,
        window_state: window_state
            .filter(|s| s.is_valid_dimensions())
            .cloned(),
    };
    let bytes =
        serde_json::to_vec_pretty(&payload).map_err(|e| format!("序列化窗口状态失败: {e}"))?;
    crate::atomic_store::atomic_write_bytes(path, &bytes)
        .map_err(|e| format!("原子保存窗口状态失败: {e}"))
}

/// 只读解析 window-state.json 中的记忆开关，不修改磁盘
fn read_remember_window_state_readonly(state_path: &Path) -> Option<bool> {
    let bytes = std::fs::read(state_path).ok()?;
    serde_json::from_slice::<WindowStateFile>(&bytes)
        .ok()
        .map(|parsed| parsed.remember_window_state)
}

/// 从 window-state.json 加载配置；不存在时从旧版 moyu-reader-settings.json 严格只读迁移
pub fn load_or_migrate_window_state_file(
    state_path: &Path,
    legacy_settings_path: &Path,
) -> (bool, Option<PersistedWindowState>) {
    match std::fs::read(state_path) {
        Ok(bytes) => match serde_json::from_slice::<WindowStateFile>(&bytes) {
            Ok(parsed) => (
                parsed.remember_window_state,
                parsed.window_state.filter(|s| s.is_valid_dimensions()),
            ),
            Err(err) => {
                log::warn!("窗口状态文件已损坏，将使用默认配置 ({state_path:?}): {err}");
                (true, None)
            }
        },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            let bytes = match std::fs::read(legacy_settings_path) {
                Ok(b) => b,
                Err(legacy_err) => {
                    if legacy_err.kind() != std::io::ErrorKind::NotFound {
                        log::warn!("读取旧版配置失败，已跳过迁移 ({legacy_settings_path:?}): {legacy_err}");
                    }
                    return (true, None);
                }
            };
            // 旧版共享文件严格只读，格式异常时不移动不修改
            let Ok(serde_json::Value::Object(map)) = serde_json::from_slice(&bytes) else {
                log::warn!("旧版共享配置格式无效，已跳过只读迁移 ({legacy_settings_path:?})");
                return (true, None);
            };
            let has_keys =
                map.contains_key(KEY_REMEMBER_WINDOW_STATE) || map.contains_key(KEY_WINDOW_STATE);
            let enabled = map
                .get(KEY_REMEMBER_WINDOW_STATE)
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let snapshot = map
                .get(KEY_WINDOW_STATE)
                .and_then(|v| serde_json::from_value::<PersistedWindowState>(v.clone()).ok())
                .filter(|s| s.is_valid_dimensions());

            if has_keys {
                if let Err(save_err) = save_window_state_file(state_path, enabled, snapshot.as_ref())
                {
                    log::warn!("迁移窗口状态至独立文件失败: {save_err}");
                }
            }
            (enabled, snapshot)
        }
        Err(err) => {
            log::warn!("读取窗口状态文件失败，将使用默认配置 ({state_path:?}): {err}");
            (true, None)
        }
    }
}

#[cfg(not(test))]
fn window_state_file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(WINDOW_STATE_FILE))
}

#[cfg(not(test))]
fn flush_snapshot(
    app: &AppHandle,
    inner: &Mutex<WindowRuntimeState>,
    persist_lock: &Mutex<()>,
    mark_closed: bool,
) {
    let Ok(_guard) = persist_lock.lock() else {
        return;
    };
    let snap = {
        let Ok(mut st) = inner.lock() else {
            return;
        };
        if !st.enabled || (mark_closed && st.closed_flushed) {
            return;
        }
        if mark_closed {
            st.closed_flushed = true;
        }
        st.snapshot.clone()
    };
    let Some(state_to_save) = snap.filter(|s| s.is_valid_dimensions()) else {
        return;
    };
    if let Some(state_path) = window_state_file_path(app) {
        if let Err(err) = save_window_state_file(&state_path, true, Some(&state_to_save)) {
            log::warn!("保存窗口状态失败: {err}");
        }
    }
}

#[cfg(not(test))]
fn get_monitor_work_areas(window: &WebviewWindow) -> (Vec<MonitorWorkArea>, Option<MonitorWorkArea>) {
    let monitors = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(MonitorWorkArea::from_monitor)
        .collect();
    let primary = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| MonitorWorkArea::from_monitor(&m));
    (monitors, primary)
}

#[cfg(not(test))]
fn sample_live_window(window: &WebviewWindow) -> Option<LiveWindowSample> {
    let maximized = window.is_maximized().ok()?;
    let minimized = window.is_minimized().ok()?;
    let fullscreen = window.is_fullscreen().ok()?;
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    let monitor_work_area = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| MonitorWorkArea::from_monitor(&m));
    let scale_factor = monitor_work_area
        .map(|m| m.scale_factor)
        .or_else(|| window.scale_factor().ok())
        .filter(|&s| is_valid_scale_factor(s));

    Some(LiveWindowSample {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized,
        minimized,
        fullscreen,
        scale_factor,
        monitor_work_area,
    })
}

/// Windows DWM Cloak 辅助：先唤醒 WebView2 首帧合成再瞬间揭开，避免冷启动白屏
#[cfg(all(not(test), target_os = "windows"))]
mod win_cloak {
    use std::ffi::{c_char, c_void};
    use std::sync::OnceLock;
    use tauri::WebviewWindow;

    const DWMWA_CLOAK: u32 = 13;
    type DwmSetWindowAttributeFn =
        unsafe extern "system" fn(*mut c_void, u32, *const c_void, u32) -> i32;

    extern "system" {
        fn LoadLibraryA(lp_lib_file_name: *const c_char) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const c_char) -> *mut c_void;
    }

    pub fn set_window_cloaked(window: &WebviewWindow, cloaked: bool) -> bool {
        static FN_CACHE: OnceLock<Option<DwmSetWindowAttributeFn>> = OnceLock::new();
        let Some(func) = *FN_CACHE.get_or_init(|| unsafe {
            let module = LoadLibraryA(c"dwmapi.dll".as_ptr());
            if module.is_null() {
                return None;
            }
            let addr = GetProcAddress(module, c"DwmSetWindowAttribute".as_ptr());
            (!addr.is_null())
                .then(|| std::mem::transmute::<*mut c_void, DwmSetWindowAttributeFn>(addr))
        }) else {
            return false;
        };
        let Ok(hwnd) = window.hwnd() else {
            return false;
        };
        if hwnd.0.is_null() {
            return false;
        }
        let value: i32 = i32::from(cloaked);
        // SAFETY: hwnd 非空，value 指针与长度满足 DwmSetWindowAttribute(DWMWA_CLOAK) 要求
        unsafe {
            func(
                hwnd.0,
                DWMWA_CLOAK,
                (&value as *const i32).cast::<c_void>(),
                std::mem::size_of::<i32>() as u32,
            ) == 0
        }
    }
}

#[cfg(all(not(test), not(target_os = "windows")))]
mod win_cloak {
    use tauri::WebviewWindow;
    pub fn set_window_cloaked(_window: &WebviewWindow, _cloaked: bool) -> bool {
        false
    }
}

/// 获取与当前主题对应的原生窗口底色 RGBA（对齐前端 App.jsx 背景色）
fn theme_background_rgba(is_dark: bool) -> (u8, u8, u8, u8) {
    if is_dark {
        (0x1e, 0x1e, 0x1e, 255)
    } else {
        (0xff, 0xff, 0xff, 255)
    }
}

#[cfg(not(test))]
fn theme_background_color(is_dark: bool) -> Color {
    let (r, g, b, a) = theme_background_rgba(is_dark);
    Color(r, g, b, a)
}

#[cfg(not(test))]
fn uncloak_window_once(window: &WebviewWindow, state: &WindowStateManager) {
    if !state.mark_uncloaked_once() {
        return;
    }
    win_cloak::set_window_cloaked(window, false);
    let _ = window.set_focus();
}

/// 先定位以匹配目标显示器 DPI 再设置物理尺寸
#[cfg(not(test))]
fn apply_normal_window_bounds(window: &WebviewWindow, bounds: &PersistedWindowState) {
    let _ = window.set_position(Position::Physical(PhysicalPosition::new(
        bounds.x, bounds.y,
    )));
    let _ = window.set_size(Size::Physical(PhysicalSize::new(
        bounds.width,
        bounds.height,
    )));
}

#[cfg(not(test))]
fn default_centered_bounds(window: &WebviewWindow, maximized: bool) -> PersistedWindowState {
    if let Some(mon) = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
    {
        let area = MonitorWorkArea::from_monitor(&mon);
        let (dw, dh) = default_physical_size_for_scale(area.scale_factor);
        let (x, y, width, height) = centered_geometry_in_area(&area, dw, dh);
        return PersistedWindowState {
            x,
            y,
            width,
            height,
            maximized,
            scale_factor: Some(area.scale_factor),
        };
    }

    let raw_scale = window.scale_factor().unwrap_or(1.0);
    let scale = if is_valid_scale_factor(raw_scale) {
        raw_scale
    } else {
        1.0
    };
    let (width, height) = default_physical_size_for_scale(scale);
    PersistedWindowState {
        x: 0,
        y: 0,
        width,
        height,
        maximized,
        scale_factor: Some(scale),
    }
}

#[cfg(not(test))]
fn compute_next_snapshot(
    window: &WebviewWindow,
    prev: Option<&PersistedWindowState>,
    sample: &LiveWindowSample,
    fallback_on_hidden: bool,
) -> Option<PersistedWindowState> {
    merge_window_snapshot(prev, sample).or_else(|| {
        (sample.maximized || (fallback_on_hidden && (sample.minimized || sample.fullscreen)))
            .then(|| default_centered_bounds(window, sample.maximized))
    })
}

/// 在防重入守卫下将窗口纠正到目标普通几何并调度落盘
#[cfg(not(test))]
fn apply_and_save_normal_bounds(
    window: &WebviewWindow,
    state: &WindowStateManager,
    target: PersistedWindowState,
) {
    let Some(_guard) = RestoringGeometryGuard::try_acquire(&state.inner) else {
        return;
    };
    apply_normal_window_bounds(window, &target);
    state.set_snapshot(Some(target));
    state.schedule_debounced_save();
}

#[cfg(not(test))]
fn heal_to_normal_window_bounds(
    window: &WebviewWindow,
    state: &WindowStateManager,
    prev: Option<&PersistedWindowState>,
    current_area: Option<&MonitorWorkArea>,
) {
    let target = match prev {
        Some(existing)
            if existing.is_valid_dimensions()
                && !current_area.is_some_and(|area| {
                    is_covering_work_area(existing.width, existing.height, area)
                }) =>
        {
            PersistedWindowState {
                maximized: false,
                ..existing.clone()
            }
        }
        _ => default_centered_bounds(window, false),
    };
    apply_and_save_normal_bounds(window, state, target);
}

#[cfg(not(test))]
fn reveal_main_window(
    window: &WebviewWindow,
    state: &WindowStateManager,
    is_dark: Option<bool>,
    from_frontend: bool,
) {
    if !state.mark_shown_once() {
        return;
    }
    log::info!(
        "显示主窗口 (来源: {}, is_dark: {:?})",
        if from_frontend {
            "frontend"
        } else {
            "fallback_timeout"
        },
        is_dark
    );
    if let Some(dark) = is_dark {
        let _ = window.set_background_color(Some(theme_background_color(dark)));
    }

    let cloaked = from_frontend && win_cloak::set_window_cloaked(window, true);
    let _ = window.show();
    if !cloaked {
        win_cloak::set_window_cloaked(window, false);
        state.mark_uncloaked_once();
        let _ = window.set_focus();
    } else {
        #[cfg(target_os = "windows")]
        {
            let app_handle = window.app_handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(UNCLOAK_FALLBACK_TIMEOUT_MS));
                let state = app_handle.state::<WindowStateManager>();
                if let Some(win) = app_handle.get_webview_window("main") {
                    uncloak_window_once(&win, &state);
                }
            });
        }
    }

    if state.is_enabled() && state.get_snapshot().is_none() {
        if let Some(sample) = sample_live_window(window) {
            if let Some(initial) = merge_window_snapshot(None, &sample) {
                state.set_snapshot(Some(initial));
                state.schedule_debounced_save();
            }
        }
    }
    state.with_state(|st| st.events_ready = true);
}

/// 启动阶段：恢复主窗口尺寸/位置/最大化状态并挂载事件监听
#[cfg(not(test))]
pub fn setup_main_window(app: &tauri::App) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let system_dark = matches!(window.theme(), Ok(Theme::Dark));
    let _ = window.set_background_color(Some(theme_background_color(system_dark)));

    let app_handle = app.handle().clone();
    let manager = app.state::<WindowStateManager>();
    let (enabled, saved_opt) = app
        .path()
        .app_data_dir()
        .map(|dir| {
            load_or_migrate_window_state_file(
                &dir.join(WINDOW_STATE_FILE),
                &dir.join(SETTINGS_STORE_FILE),
            )
        })
        .unwrap_or((true, None));
    manager.with_state(|st| st.enabled = enabled);

    if enabled {
        if let Some(saved) = saved_opt {
            let (monitors, primary) = get_monitor_work_areas(&window);
            if let Some(placement) = resolve_restored_geometry(&saved, &monitors, primary) {
                let (next_snapshot, maximize) = match placement {
                    RestoredPlacement::Positioned {
                        x,
                        y,
                        width,
                        height,
                        maximized,
                    } => {
                        let scale_factor = window
                            .current_monitor()
                            .ok()
                            .flatten()
                            .map(|m| m.scale_factor())
                            .or(saved.scale_factor)
                            .filter(|&s| is_valid_scale_factor(s));
                        let bounds = PersistedWindowState {
                            x,
                            y,
                            width,
                            height,
                            maximized,
                            scale_factor,
                        };
                        apply_normal_window_bounds(&window, &bounds);
                        (Some(bounds), maximized)
                    }
                    RestoredPlacement::CenteredFallback {
                        width,
                        height,
                        maximized,
                    } => {
                        let snap = if let Some(area) = primary.or_else(|| monitors.first().copied())
                        {
                            let (cx, cy, cw, ch) = centered_geometry_in_area(&area, width, height);
                            let bounds = PersistedWindowState {
                                x: cx,
                                y: cy,
                                width: cw,
                                height: ch,
                                maximized,
                                scale_factor: Some(area.scale_factor),
                            };
                            apply_normal_window_bounds(&window, &bounds);
                            bounds
                        } else {
                            let _ =
                                window.set_size(Size::Physical(PhysicalSize::new(width, height)));
                            let _ = window.center();
                            let scale = window
                                .scale_factor()
                                .ok()
                                .filter(|&s| is_valid_scale_factor(s));
                            window.outer_position().ok().map_or(saved, |pos| {
                                PersistedWindowState {
                                    x: pos.x,
                                    y: pos.y,
                                    width,
                                    height,
                                    maximized,
                                    scale_factor: scale,
                                }
                            })
                        };
                        (Some(snap), maximized)
                    }
                };
                if maximize {
                    // 启动期保持 DWM Cloak 直至 reveal_main_window 解封，避免闪框
                    let _ = win_cloak::set_window_cloaked(&window, true);
                    let _ = window.maximize();
                }
                manager.set_snapshot(next_snapshot);
            }
        }
    }

    let fallback_app = app_handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(REVEAL_FALLBACK_TIMEOUT_MS));
        let state = fallback_app.state::<WindowStateManager>();
        let already_shown = state.inner.lock().map(|st| st.shown).unwrap_or(true);
        if !already_shown {
            if let Some(win) = fallback_app.get_webview_window("main") {
                reveal_main_window(&win, &state, None, false);
            }
        }
    });

    manager.ensure_debounce_worker(app_handle.clone());

    let window_clone = window.clone();
    window.on_window_event(move |event| {
        let state = app_handle.state::<WindowStateManager>();
        match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                if !state.should_sample_events() {
                    return;
                }
                let Some(sample) = sample_live_window(&window_clone) else {
                    return;
                };
                let prev = state.get_snapshot();
                if prev.as_ref().is_some_and(|p| p.maximized)
                    && !sample.maximized
                    && !sample.minimized
                    && !sample.fullscreen
                    && is_sample_covering(&sample)
                {
                    heal_to_normal_window_bounds(
                        &window_clone,
                        &state,
                        prev.as_ref(),
                        sample.monitor_work_area.as_ref(),
                    );
                    return;
                }
                let next = compute_next_snapshot(&window_clone, prev.as_ref(), &sample, false);
                if next != prev {
                    state.set_snapshot(next);
                    state.schedule_debounced_save();
                }
            }
            WindowEvent::ScaleFactorChanged { .. } => {
                if !state.should_sample_events() {
                    return;
                }
                let Some(sample) = sample_live_window(&window_clone) else {
                    return;
                };
                if sample.minimized || sample.fullscreen {
                    return;
                }
                let prev = state.get_snapshot();
                if sample.maximized {
                    let next = compute_next_snapshot(&window_clone, prev.as_ref(), &sample, false);
                    if next != prev {
                        state.set_snapshot(next);
                        state.schedule_debounced_save();
                    }
                    return;
                }
                let Some(candidate) = merge_window_snapshot(prev.as_ref(), &sample) else {
                    return;
                };
                let (monitors, primary) = get_monitor_work_areas(&window_clone);
                if let Some(placement) = resolve_restored_geometry(&candidate, &monitors, primary) {
                    let corrected = match placement {
                        RestoredPlacement::Positioned {
                            x,
                            y,
                            width,
                            height,
                            ..
                        } if x != sample.x
                            || y != sample.y
                            || width != sample.width
                            || height != sample.height =>
                        {
                            Some(PersistedWindowState {
                                x,
                                y,
                                width,
                                height,
                                maximized: false,
                                scale_factor: candidate.scale_factor,
                            })
                        }
                        RestoredPlacement::CenteredFallback { width, height, .. } => {
                            Some(primary.or_else(|| monitors.first().copied()).map_or_else(
                                || default_centered_bounds(&window_clone, false),
                                |area| {
                                    let (cx, cy, cw, ch) =
                                        centered_geometry_in_area(&area, width, height);
                                    PersistedWindowState {
                                        x: cx,
                                        y: cy,
                                        width: cw,
                                        height: ch,
                                        maximized: false,
                                        scale_factor: Some(area.scale_factor),
                                    }
                                },
                            ))
                        }
                        _ => None,
                    };
                    if let Some(target) = corrected {
                        apply_and_save_normal_bounds(&window_clone, &state, target);
                        return;
                    }
                }
                if Some(&candidate) != prev.as_ref() {
                    state.set_snapshot(Some(candidate));
                    state.schedule_debounced_save();
                }
            }
            WindowEvent::CloseRequested { .. } => {
                let events_ready = state
                    .with_state(|st| {
                        st.shutting_down = true;
                        st.events_ready && st.enabled && !st.closed_flushed
                    })
                    .unwrap_or(false);
                if events_ready {
                    if let Some(sample) = sample_live_window(&window_clone) {
                        let prev = state.get_snapshot();
                        let next =
                            compute_next_snapshot(&window_clone, prev.as_ref(), &sample, false);
                        state.set_snapshot(next);
                    }
                }
                flush_snapshot(&app_handle, &state.inner, &state.persist_lock, true);
            }
            WindowEvent::Destroyed => {
                state.with_state(|st| st.shutting_down = true);
                flush_snapshot(&app_handle, &state.inner, &state.persist_lock, true);
            }
            _ => {}
        }
    });
}

/// 应用退出兜底：冻结事件并落盘内存中最后一次稳定快照
#[cfg(not(test))]
pub fn handle_app_exit(app: &AppHandle) {
    let state = app.state::<WindowStateManager>();
    state.with_state(|st| st.shutting_down = true);
    flush_snapshot(app, &state.inner, &state.persist_lock, true);
}

/// 前端首帧渲染就绪后调用：同步主题底色并显示主窗口（幂等）
#[cfg(not(test))]
#[tauri::command]
pub fn show_main_window(
    window: WebviewWindow,
    state: State<'_, WindowStateManager>,
    is_dark: Option<bool>,
) {
    reveal_main_window(&window, &state, is_dark, true);
}

/// 前端确认 GPU 合成器完成首帧绘制后调用：解除 DWM 遮罩
#[cfg(not(test))]
#[tauri::command]
pub fn uncloak_main_window(window: WebviewWindow, state: State<'_, WindowStateManager>) {
    uncloak_window_once(&window, &state);
}

/// 运行期主题切换时同步更新原生窗口容器底色
#[cfg(not(test))]
#[tauri::command]
pub fn set_window_theme_background(window: WebviewWindow, is_dark: bool) {
    let _ = window.set_background_color(Some(theme_background_color(is_dark)));
}

/// 查询主窗口当前是否处于最大化状态
#[cfg(not(test))]
#[tauri::command]
pub fn is_main_window_maximized(window: WebviewWindow) -> Result<bool, String> {
    window
        .is_maximized()
        .map_err(|e| format!("查询窗口最大化状态失败: {e}"))
}

/// 切换主窗口最大化/还原状态，并在还原后仍占满工作区时自愈回普通尺寸
#[cfg(not(test))]
#[tauri::command]
pub fn toggle_main_window_maximize(
    window: WebviewWindow,
    state: State<'_, WindowStateManager>,
) -> Result<bool, String> {
    let currently_maximized = window.is_maximized().unwrap_or(false);
    let prev = state.get_snapshot();

    if currently_maximized {
        window
            .unmaximize()
            .map_err(|e| format!("恢复窗口失败: {e}"))?;
        if state.is_enabled() {
            if let Some(sample) = sample_live_window(&window) {
                if is_sample_covering(&sample) {
                    if prev.is_some() {
                        heal_to_normal_window_bounds(
                            &window,
                            &state,
                            prev.as_ref(),
                            sample.monitor_work_area.as_ref(),
                        );
                    }
                } else {
                    let next = compute_next_snapshot(&window, prev.as_ref(), &sample, false);
                    if next != prev {
                        state.set_snapshot(next);
                        state.schedule_debounced_save();
                    }
                }
            }
        }
        return Ok(false);
    }

    // 兼容 DPI 切换后系统最大化标志丢失但窗口仍占满工作区的情况
    if prev.as_ref().is_some_and(|p| p.maximized) {
        if let Some(sample) = sample_live_window(&window) {
            if is_sample_covering(&sample) {
                heal_to_normal_window_bounds(
                    &window,
                    &state,
                    prev.as_ref(),
                    sample.monitor_work_area.as_ref(),
                );
                return Ok(false);
            }
        }
    }

    window
        .maximize()
        .map_err(|e| format!("最大化窗口失败: {e}"))?;
    Ok(true)
}

/// 读取“记住窗口大小与位置”开关状态
#[cfg(not(test))]
#[tauri::command]
pub fn get_remember_window_state(
    app: AppHandle,
    state: State<'_, WindowStateManager>,
) -> Result<bool, String> {
    let _guard = state
        .persist_lock
        .lock()
        .map_err(|_| "获取窗口状态读取锁失败".to_string())?;
    if let Some(path) = window_state_file_path(&app) {
        if let Some(enabled) = read_remember_window_state_readonly(&path) {
            state.with_state(|st| st.enabled = enabled);
            return Ok(enabled);
        }
    }
    Ok(state.is_enabled())
}

/// 更新“记住窗口大小与位置”开关状态并立即同步原子持久化
#[cfg(not(test))]
#[tauri::command]
pub fn set_remember_window_state(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WindowStateManager>,
    enabled: bool,
) -> Result<(), String> {
    let _guard = state
        .persist_lock
        .lock()
        .map_err(|_| "获取窗口状态写入锁失败".to_string())?;
    let state_path =
        window_state_file_path(&app).ok_or_else(|| "获取应用数据目录失败".to_string())?;

    let snap_to_save = if enabled {
        let prev = state.get_snapshot();
        sample_live_window(&window)
            .and_then(|sample| compute_next_snapshot(&window, prev.as_ref(), &sample, true))
            .or(prev)
    } else {
        None
    };

    save_window_state_file(&state_path, enabled, snap_to_save.as_ref())?;
    state.with_state(|st| {
        st.enabled = enabled;
        st.snapshot = snap_to_save;
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn monitor(x: i32, y: i32, width: u32, height: u32, scale_factor: f64) -> MonitorWorkArea {
        MonitorWorkArea {
            x,
            y,
            width,
            height,
            scale_factor,
        }
    }

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("moyu_ws_{label}_{}_{ts}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn merge_window_snapshot_preserves_and_guards_normal_bounds() {
        let area = monitor(0, 0, 1920, 1040, 1.0);
        let normal = PersistedWindowState {
            x: 120,
            y: 80,
            width: 1010,
            height: 680,
            maximized: false,
            scale_factor: Some(1.0),
        };
        let sample = |x, y, width, height, maximized, minimized, fullscreen| LiveWindowSample {
            x,
            y,
            width,
            height,
            maximized,
            minimized,
            fullscreen,
            scale_factor: Some(1.0),
            monitor_work_area: Some(area),
        };

        // 最大化仅翻转标志，保留普通几何
        let max_state =
            merge_window_snapshot(Some(&normal), &sample(-8, -8, 1920, 1040, true, false, false))
                .unwrap();
        assert_eq!(
            max_state,
            PersistedWindowState {
                maximized: true,
                ..normal.clone()
            }
        );

        // 最小化与全屏均忽略
        assert_eq!(
            merge_window_snapshot(Some(&normal), &sample(-32000, -32000, 160, 28, false, true, false)),
            Some(normal.clone())
        );
        assert_eq!(
            merge_window_snapshot(Some(&normal), &sample(0, 0, 1920, 1080, false, false, true)),
            Some(normal.clone())
        );

        // 退出最大化但仍占满工作区时，保护原有普通小窗口尺寸
        assert_eq!(
            merge_window_snapshot(Some(&max_state), &sample(0, 0, 1920, 1040, false, false, false)),
            Some(normal)
        );

        // 真正还原到小窗口尺寸时更新坐标与宽高
        let restored =
            merge_window_snapshot(Some(&max_state), &sample(240, 150, 1200, 760, false, false, false))
                .unwrap();
        assert_eq!((restored.x, restored.y, restored.width, restored.height, restored.maximized), (240, 150, 1200, 760, false));
    }

    #[test]
    fn resolve_restored_geometry_clamps_heals_and_handles_dpi_fallback() {
        let primary_100 = monitor(0, 0, 1920, 1040, 1.0);

        // 主屏顶部越界钳位到工作区顶边
        let clamped = PersistedWindowState {
            x: 150,
            y: -25,
            width: 1200,
            height: 800,
            maximized: true,
            scale_factor: Some(1.0),
        };
        assert_eq!(
            resolve_restored_geometry(&clamped, &[primary_100], Some(primary_100)),
            Some(RestoredPlacement::Positioned {
                x: 150,
                y: 0,
                width: 1200,
                height: 800,
                maximized: true,
            })
        );

        // 旧污染快照（最大化且普通尺寸占满工作区）自愈为居中默认尺寸
        let polluted = PersistedWindowState {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
            maximized: true,
            scale_factor: Some(1.0),
        };
        assert_eq!(
            resolve_restored_geometry(&polluted, &[primary_100], Some(primary_100)),
            Some(RestoredPlacement::Positioned {
                x: 455,
                y: 180,
                width: 1010,
                height: 680,
                maximized: true,
            })
        );

        // 副屏断开后按 200% -> 100% DPI 比例换算回退居中
        let detached_200 = PersistedWindowState {
            x: 2500,
            y: 100,
            width: 2020,
            height: 1360,
            maximized: false,
            scale_factor: Some(2.0),
        };
        assert_eq!(
            resolve_restored_geometry(&detached_200, &[primary_100], Some(primary_100)),
            Some(RestoredPlacement::CenteredFallback {
                width: 1010,
                height: 680,
                maximized: false,
            })
        );

        // 非法尺寸与非法缩放因子直接拒绝
        for bad in [
            PersistedWindowState { width: 80, ..clamped.clone() },
            PersistedWindowState { height: 20_000, ..clamped.clone() },
            PersistedWindowState { scale_factor: Some(f64::NAN), ..clamped },
        ] {
            assert_eq!(resolve_restored_geometry(&bad, &[primary_100], Some(primary_100)), None);
        }

        // 居中计算与钳位
        let area = monitor(100, 40, 1440, 900, 1.0);
        assert_eq!(centered_geometry_in_area(&area, 1010, 680), (315, 150, 1010, 680));
        assert_eq!(centered_geometry_in_area(&area, 2000, 1200), (100, 40, 1440, 900));
    }

    #[test]
    fn load_or_migrate_is_readonly_for_legacy_and_resets_corrupt_without_backup() {
        let dir = temp_dir("migrate");
        let state_path = dir.join(WINDOW_STATE_FILE);
        let legacy_path = dir.join(SETTINGS_STORE_FILE);
        let legacy_json = r#"{"progress_book1":420,"pref_remember_window_state":true,"window_state":{"x":150,"y":90,"width":1120,"height":740,"maximized":false,"scale_factor":1.25}}"#;
        std::fs::write(&legacy_path, legacy_json).unwrap();

        let (enabled, migrated) = load_or_migrate_window_state_file(&state_path, &legacy_path);
        assert!(enabled);
        let snap = migrated.expect("should migrate legacy window_state");
        assert_eq!((snap.width, snap.height, snap.scale_factor), (1120, 740, Some(1.25)));
        assert_eq!(std::fs::read_to_string(&legacy_path).unwrap(), legacy_json);
        assert!(state_path.exists());

        // window-state.json 损坏时回退默认且不生成 .corrupt. 备份
        std::fs::write(&state_path, "{broken").unwrap();
        assert_eq!(load_or_migrate_window_state_file(&state_path, &legacy_path), (true, None));
        let has_bak = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".corrupt."));
        assert!(!has_bak);

        // 旧配置损坏时也保持原文件不变
        let _ = std::fs::remove_file(&state_path);
        std::fs::write(&legacy_path, "{broken_legacy").unwrap();
        assert_eq!(load_or_migrate_window_state_file(&state_path, &legacy_path), (true, None));
        assert_eq!(std::fs::read_to_string(&legacy_path).unwrap(), "{broken_legacy");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn theme_background_rgba_matches_dark_and_light() {
        assert_eq!(theme_background_rgba(true), (0x1e, 0x1e, 0x1e, 255));
        assert_eq!(theme_background_rgba(false), (0xff, 0xff, 0xff, 255));
    }
}
