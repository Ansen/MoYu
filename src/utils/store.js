import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './runtime.js';

const KEY_PREFIX = 'moyu_progress_';

// 同一进程内串行化进度读写，避免 IPC 乱序导致旧位置覆盖新位置
let queue = Promise.resolve();
function enqueue(operation) {
  const run = queue.then(operation);
  queue = run.catch(() => {});
  return run;
}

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

function isValidProgressValue(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

// 本地兜底记录：Rust 写盘失败 / 非桌面环境时保存最新进度，成功落盘后清除
function readFallback(storage, bookId) {
  try {
    const raw = storage?.getItem(KEY_PREFIX + bookId);
    if (raw === null || raw === undefined) return null;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw; // 兼容旧版直接保存的 CFI 裸字符串
    }
    const value = parsed?.pending === true ? parsed.value : parsed; // 兼容旧版 pending 包装
    return isValidProgressValue(value) ? value : null;
  } catch {
    return null;
  }
}

function writeFallback(storage, bookId, value) {
  try {
    storage?.setItem(KEY_PREFIX + bookId, JSON.stringify(value));
  } catch {
    // 配额不足时放弃兜底
  }
}

function clearFallback(storage, bookId) {
  try {
    storage?.removeItem(KEY_PREFIX + bookId);
  } catch {
    // 忽略存储异常
  }
}

/**
 * 保存阅读进度（桌面端由 Rust 原子写盘；失败时落本地兜底，下次加载补写）
 * @param {string} bookId
 * @param {string|number} value EPUB CFI / TXT 滚动位置
 * @param {{ invokeFn?: Function, storage?: Storage }} [options]
 */
export async function saveReadingProgress(bookId, value, options = {}) {
  if (!bookId || !isValidProgressValue(value)) return;
  const id = String(bookId);
  const storage = getStorage(options);
  const invoker = getInvoker(options);

  // 先同步落兜底：窗口随即关闭或 IPC 卡住时也不会丢最新位置
  writeFallback(storage, id, value);
  if (!invoker) return;

  return enqueue(async () => {
    try {
      await invoker('save_reading_progress', { bookId: id, value });
      // 仅当兜底仍是本次写入的值时才清除，保留期间产生的更新
      if (readFallback(storage, id) === value) clearFallback(storage, id);
    } catch (err) {
      console.error('Failed to save reading progress:', err);
    }
  });
}

/**
 * 加载阅读进度（兜底记录优先：它一定比磁盘新）
 * @returns {Promise<string|number|null>}
 */
export async function loadReadingProgress(bookId, options = {}) {
  if (!bookId) return null;
  const id = String(bookId);
  const storage = getStorage(options);
  const invoker = getInvoker(options);

  if (!invoker) return readFallback(storage, id);

  return enqueue(async () => {
    const local = readFallback(storage, id);
    try {
      if (local !== null) {
        await invoker('save_reading_progress', { bookId: id, value: local });
        if (readFallback(storage, id) === local) clearFallback(storage, id);
        return local;
      }
      const disk = await invoker('load_reading_progress', { bookId: id });
      return disk ?? null;
    } catch (err) {
      console.error('Failed to sync reading progress:', err);
      return readFallback(storage, id);
    }
  });
}
