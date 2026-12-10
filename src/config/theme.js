/**
 * 应用全局主题配置单一入口 (SSOT)。
 *
 * 集中维护：
 * 1. 主题模式枚举、持久化键名与系统深浅解析逻辑
 * 2. 主窗口 / 首屏防白屏背景色（须与 index.html、src-tauri/src/window_state.rs 保持一致）
 * 3. Canvas 示波器（MorseTimelineCanvas）的明暗双套运行期色板
 */

export const THEME_STORAGE_KEY = 'theme';

export const THEME_MODES = Object.freeze(['system', 'light', 'dark']);

/**
 * 窗口底色（与 index.html 首屏内联脚本及 Rust theme_background_rgba 对齐）
 */
export const THEME_WINDOW_BG = Object.freeze({
  light: '#ffffff',
  dark: '#1e1e1e',
});

/**
 * 浏览器 / 系统元信息主题色
 */
export const THEME_META_COLOR = Object.freeze({
  light: '#f8fafc',
  dark: '#141414',
});

/**
 * 双轨示波器 Canvas 运行期色板
 */
export const THEME_CANVAS_PALETTE = Object.freeze({
  light: Object.freeze({
    bg: '#f8fafc',
    grid: '#e2e8f0',
    divider: '#cbd5e1',
    playhead: '#2563eb',
    playheadGlow: 'rgba(37, 99, 235, 0.25)',
    targetPulse: '#4338ca',
    userPulseGood: '#059669',
    userPulseActive: '#10b981',
    placeholder: '#e2e8f0',
  }),
  dark: Object.freeze({
    bg: '#141414',
    grid: '#232325',
    divider: '#2e2e30',
    playhead: '#38bdf8',
    playheadGlow: 'rgba(56, 189, 248, 0.35)',
    targetPulse: '#06b6d4',
    userPulseGood: '#10b981',
    userPulseActive: '#34d399',
    placeholder: '#2a2a2c',
  }),
});

/**
 * 规范化主题模式字符串，非法输入回退为 'system'
 */
export function normalizeThemeMode(value) {
  return THEME_MODES.includes(value) ? value : 'system';
}

/**
 * 解析当前生效的深色状态
 */
export function resolveIsDark(targetTheme, prefersDark) {
  const mode = normalizeThemeMode(targetTheme);
  if (mode === 'system') {
    if (typeof prefersDark === 'boolean') return prefersDark;
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  }
  return mode === 'dark';
}

/**
 * 获取当前深浅模式对应的窗口底色
 */
export function getWindowBackgroundColor(isDark) {
  return isDark ? THEME_WINDOW_BG.dark : THEME_WINDOW_BG.light;
}

/**
 * 获取当前深浅模式对应的示波器 Canvas 色板
 */
export function getCanvasPalette(isDark) {
  return isDark ? THEME_CANVAS_PALETTE.dark : THEME_CANVAS_PALETTE.light;
}
