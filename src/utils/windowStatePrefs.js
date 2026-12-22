import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './runtime.js';

export const KEY_REMEMBER_WINDOW_STATE = 'pref_remember_window_state';

function getStorage(options) {
  if (options.storage !== undefined) return options.storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function getInvoker(options) {
  if (typeof options.invokeFn === 'function') return options.invokeFn;
  return isTauriRuntime() ? invoke : null;
}

function mirrorRemember(storage, enabled) {
  try {
    storage?.setItem(KEY_REMEMBER_WINDOW_STATE, enabled ? 'true' : 'false');
  } catch {
    // 忽略存储异常
  }
}

/** 读取“记住窗口大小与位置”开关（后端为准，失败回退本地镜像，默认 true） */
export async function loadRememberWindowState(options = {}) {
  const storage = getStorage(options);
  const invoker = getInvoker(options);
  if (invoker) {
    try {
      const value = await invoker('get_remember_window_state');
      if (typeof value === 'boolean') {
        mirrorRemember(storage, value);
        return value;
      }
    } catch {
      // 后端暂不可用时使用本地镜像
    }
  }
  try {
    return storage?.getItem(KEY_REMEMBER_WINDOW_STATE) !== 'false';
  } catch {
    return true;
  }
}

/** 保存开关并同步 Rust 侧；后端失败返回 false 且不改本地镜像 */
export async function saveRememberWindowState(enabled, options = {}) {
  const normalized = Boolean(enabled);
  const storage = getStorage(options);
  const invoker = getInvoker(options);
  if (invoker) {
    try {
      await invoker('set_remember_window_state', { enabled: normalized });
    } catch (err) {
      console.error('Failed to sync remember window state:', err);
      return false;
    }
  }
  mirrorRemember(storage, normalized);
  return true;
}

/** 查询主窗口是否最大化：优先后端权威命令，失败回退窗口 API */
export async function queryMainWindowMaximized({ invokeFn, win } = {}) {
  const invoker = getInvoker({ invokeFn });
  try {
    if (invoker) {
      const maximized = await invoker('is_main_window_maximized');
      if (typeof maximized === 'boolean') return maximized;
    }
  } catch {
    // 回退到窗口 API
  }
  try {
    const maximized = await win?.isMaximized?.();
    return typeof maximized === 'boolean' ? maximized : null;
  } catch {
    return null;
  }
}

/** 切换最大化：优先后端权威命令（含自愈），失败回退窗口 API；返回切换后的状态 */
export async function toggleMainWindowMaximize({ invokeFn, win } = {}) {
  const invoker = getInvoker({ invokeFn });
  try {
    if (invoker) {
      const maximized = await invoker('toggle_main_window_maximize');
      if (typeof maximized === 'boolean') return maximized;
    }
  } catch {
    // 回退到窗口 API
  }
  try {
    await win?.toggleMaximize?.();
    const maximized = await win?.isMaximized?.();
    return typeof maximized === 'boolean' ? maximized : null;
  } catch {
    return null;
  }
}

/**
 * 窗口最大化状态监听器：onResized 防抖刷新 + 请求序号防乱序 + 卸载竞态保护
 * @returns {{ start: Function, stop: Function, refresh: Function, applyAuthoritativeState: (maximized: boolean) => void }}
 */
export function createWindowMaximizedMonitor({ win = null, invokeFn, onMaximizedChange, debounceMs = 50 } = {}) {
  let cancelled = false;
  let reqSeq = 0;
  let unlisten = null;
  let timer = null;

  const refresh = async () => {
    const seq = ++reqSeq;
    const maximized = await queryMainWindowMaximized({ invokeFn, win });
    if (cancelled || seq !== reqSeq || typeof maximized !== 'boolean') return;
    onMaximizedChange?.(maximized);
  };

  const scheduleRefresh = () => {
    if (cancelled) return;
    clearTimeout(timer);
    if (debounceMs <= 0) {
      void refresh();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      void refresh();
    }, debounceMs);
  };

  const start = () => {
    void refresh();
    if (typeof win?.onResized !== 'function') return;
    Promise.resolve(win.onResized(scheduleRefresh))
      .then((u) => {
        if (typeof u !== 'function') return;
        // 注册完成前已卸载（StrictMode）时立即退订
        if (cancelled) u();
        else unlisten = u;
      })
      .catch(() => {});
  };

  const stop = () => {
    cancelled = true;
    reqSeq += 1;
    clearTimeout(timer);
    timer = null;
    unlisten?.();
    unlisten = null;
  };

  // 主动应用权威状态，并作废此前未决的查询
  const applyAuthoritativeState = (maximized) => {
    reqSeq += 1;
    if (!cancelled && typeof maximized === 'boolean') onMaximizedChange?.(maximized);
  };

  return { start, stop, refresh, applyAuthoritativeState };
}
