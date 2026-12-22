/**
 * 运行时通用小工具（环境检测 / 文件名清洗 / 有界并发）
 */

/** 是否运行在 Tauri 桌面壳内 */
export function isTauriRuntime() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
}

/** 清洗文件名中的非法字符（Windows / macOS / Linux 通用） */
export function sanitizeFilename(name, fallback = 'Telegram') {
  const cleaned = String(name ?? '').replace(/[/\\:*?"<>|]/g, '_').trim();
  return cleaned || fallback;
}

/**
 * 有界并发执行：最多同时运行 limit 个 worker。
 * 任一 worker 抛错或 shouldCancel() 返回 true 时停止领取新任务，
 * 但会等待已启动的 worker 全部结束后再抛出首个错误。
 * @param {Array} items 待处理项
 * @param {number} limit 并发上限
 * @param {(item: any, index: number) => Promise<void>} worker 处理函数
 * @param {() => boolean} [shouldCancel] 返回 true 时不再领取新任务
 */
export async function runConcurrent(items, limit, worker, shouldCancel) {
  if (!Array.isArray(items) || items.length === 0) return;
  let cursor = 0;
  let hasError = false;
  let firstError = null;
  const workerCount = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  const runners = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      if (hasError || shouldCancel?.()) return;
      const index = cursor++;
      try {
        await worker(items[index], index);
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
        return;
      }
    }
  });
  await Promise.all(runners);
  if (hasError) throw firstError;
}
