import { invoke } from '@tauri-apps/api/core';

const LOCAL_PROGRESS_PREFIX = 'moyu_progress_';
const BROWSER_PROGRESS_PREFIX = 'moyu_browser_progress_';
const progressQueues = new Map();
const progressSessionId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
let progressRevision = 0;

function getDefaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// 同一本书的读写按调用顺序完成，避免较慢的补写覆盖用户刚保存的新位置。
function enqueueProgress(bookId, operation) {
  const previous = progressQueues.get(bookId) ?? Promise.resolve();
  const result = previous.then(operation);
  const settled = result.then(() => {}, () => {});
  progressQueues.set(bookId, settled);
  void settled.then(() => {
    if (progressQueues.get(bookId) === settled) progressQueues.delete(bookId);
  });
  return result;
}

function resolveInvoker(customInvoke) {
  if (typeof customInvoke === 'function') {
    return customInvoke;
  }
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    return null;
  }
  return invoke;
}

function isValidProgressValue(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function readLocalProgress(storage, bookId, prefix = LOCAL_PROGRESS_PREFIX) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${prefix}${bookId}`);
    if (raw === null || raw === undefined) return null;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw;
    }
    // 兼容旧版直接保存的数字/CFI，以及新版带待补写标记的记录。
    const value = parsed?.pending === true ? parsed.value : parsed;
    if (!isValidProgressValue(value)) {
      return null;
    }
    return { value, raw, pending: parsed?.pending === true };
  } catch {
    return null;
  }
}

function writeLocalProgress(storage, bookId, value, pending = false) {
  const key = `${pending ? LOCAL_PROGRESS_PREFIX : BROWSER_PROGRESS_PREFIX}${bookId}`;
  const raw = JSON.stringify(pending
    ? { pending: true, value, revision: `${progressSessionId}:${++progressRevision}` }
    : value);
  let previousRaw;
  let written = false;
  // 保存前记录旧值：若 setItem 因配额失败，成功落盘后仍需淘汰这个旧值。
  try {
    previousRaw = storage?.getItem(key);
  } catch {
    // 无法读取时不能推断旧记录内容。
  }
  try {
    if (storage) {
      storage.setItem(key, raw);
      written = true;
    }
  } catch {
    // 继续尝试后端保存，清理时只处理这次写入之前看到的旧记录。
  }
  return { raw, previousRaw, written };
}

function clearLocalProgress(storage, bookId, expectedRaw) {
  if (!storage || expectedRaw === undefined || expectedRaw === null) return;
  try {
    const key = `${LOCAL_PROGRESS_PREFIX}${bookId}`;
    // 不清除其他窗口在等待 IPC 期间写入的更新记录。
    if (storage.getItem(key) === expectedRaw) storage.removeItem(key);
  } catch {
    // 清理失败时保留同一进度，后续可再次补写。
  }
}

/**
 * 保存阅读进度（桌面端通过 Rust 原子写盘，防止直接关机/强杀截断损坏配置文件）
 * @param {string} bookId - 电子书的唯一ID (如文件名或哈希)
 * @param {string|number} cfiOrPercent - EPUB的CFI或者TXT的滚动位置
 * @param {{ invokeFn?: Function, storage?: Storage }} [options]
 */
export async function saveReadingProgress(bookId, cfiOrPercent, options = {}) {
  if (!bookId || !isValidProgressValue(cfiOrPercent)) {
    return;
  }
  const normalizedId = String(bookId);
  const storage = options.storage ?? getDefaultStorage();
  const invoker = resolveInvoker(options.invokeFn);

  if (!invoker) {
    writeLocalProgress(storage, normalizedId, cfiOrPercent);
    return;
  }
  // 必须在排队前同步写入；旧 IPC 卡住或窗口随即关闭也不会阻止记录最新位置。
  const journal = writeLocalProgress(storage, normalizedId, cfiOrPercent, true);
  return enqueueProgress(normalizedId, async () => {
    try {
      await invoker('save_reading_progress', {
        bookId: normalizedId,
        value: cfiOrPercent,
      });
      clearLocalProgress(storage, normalizedId, journal.written ? journal.raw : journal.previousRaw);
    } catch (err) {
      console.error('Failed to save reading progress via atomic store:', err);
    }
  });
}

/**
 * 加载阅读进度
 * @param {string} bookId - 电子书的唯一ID
 * @param {{ invokeFn?: Function, storage?: Storage }} [options]
 * @returns {Promise<string|number|null>}
 */
export async function loadReadingProgress(bookId, options = {}) {
  if (!bookId) {
    return null;
  }
  const normalizedId = String(bookId);
  const storage = options.storage ?? getDefaultStorage();
  const invoker = resolveInvoker(options.invokeFn);

  if (!invoker) {
    const browser = readLocalProgress(storage, normalizedId, BROWSER_PROGRESS_PREFIX);
    if (browser) return browser.value;
    const legacy = readLocalProgress(storage, normalizedId);
    // 浏览器可读取旧版裸值，但不消费桌面端待补写记录。
    return legacy && !legacy.pending ? legacy.value : null;
  }

  return enqueueProgress(normalizedId, async () => {
    const local = readLocalProgress(storage, normalizedId);

    if (local?.pending) {
      try {
        await invoker('save_reading_progress', {
          bookId: normalizedId,
          value: local.value,
        });
        clearLocalProgress(storage, normalizedId, local.raw);
      } catch (err) {
        console.error('Failed to retry pending reading progress:', err);
      }
      return local.value;
    }

    try {
      const val = await invoker('load_reading_progress', {
        bookId: normalizedId,
      });
      if (val !== undefined && val !== null) {
        const current = readLocalProgress(storage, normalizedId);
        // 等待磁盘读返回期间若有更新的保存产生 pending 记录，必须优先保留并返回最新值。
        if (current?.pending) {
          return current.value;
        }
        if (local) clearLocalProgress(storage, normalizedId, local.raw);
        return val;
      }
      if (!local) return null;

      // 裸值来源不明，只有磁盘缺少记录才迁移；查询期间的新保存必须优先保留。
      const current = readLocalProgress(storage, normalizedId);
      if (current?.raw !== local.raw) return current?.value ?? null;
      const journal = writeLocalProgress(storage, normalizedId, local.value, true);
      await invoker('save_reading_progress', { bookId: normalizedId, value: local.value });
      clearLocalProgress(storage, normalizedId, journal.written ? journal.raw : journal.previousRaw);
      return local.value;
    } catch (err) {
      console.error('Failed to load reading progress via atomic store:', err);
      return readLocalProgress(storage, normalizedId)?.value ?? null;
    }
  });
}
