import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadReadingProgress, saveReadingProgress } from '../src/utils/store.js';

function createStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

export async function testReadingProgressRecovery() {
  console.log('--- Running Reading Progress Failure Recovery Tests ---');
  const originalError = console.error;
  console.error = () => {}; // 以下用例主动注入磁盘/IPC 错误
  try {
    // 写盘失败后，兜底记录保留最新进度；下次加载补写成功并清除兜底
    for (const [oldValue, newValue] of [[100, 500], [null, 0], [null, 'epubcfi(/6/4)']]) {
      const storage = createStorage();
      let disk = oldValue;
      let failWrites = true;
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') return disk;
        if (failWrites) throw new Error('disk unavailable');
        disk = args.value;
      };
      const options = { storage, invokeFn };
      await saveReadingProgress('recovery', newValue, options);
      assert.equal(disk, oldValue);
      assert.notEqual(storage.getItem('moyu_progress_recovery'), null);

      // 补写仍失败：继续返回并保留兜底
      assert.equal(await loadReadingProgress('recovery', options), newValue);
      assert.notEqual(storage.getItem('moyu_progress_recovery'), null);

      failWrites = false;
      assert.equal(await loadReadingProgress('recovery', options), newValue);
      assert.equal(disk, newValue);
      assert.equal(storage.getItem('moyu_progress_recovery'), null);
      assert.equal(await loadReadingProgress('recovery', options), newValue);
    }

    // 成功保存淘汰此前失败遗留的兜底
    {
      const storage = createStorage({ moyu_progress_newer: '500' });
      let disk = 100;
      const invokeFn = async (cmd, args) => (cmd === 'load_reading_progress' ? disk : (disk = args.value));
      await saveReadingProgress('newer', 600, { storage, invokeFn });
      assert.equal(storage.getItem('moyu_progress_newer'), null);
      assert.equal(await loadReadingProgress('newer', { storage, invokeFn }), 600);
    }

    // 兼容旧版：裸数字 / JSON 字符串 / 裸 CFI / pending 包装对象
    for (const [raw, expected] of [
      ['0', 0],
      ['500', 500],
      ['"epubcfi(/6/4)"', 'epubcfi(/6/4)'],
      ['epubcfi(/6/8)', 'epubcfi(/6/8)'],
      ['{"pending":true,"value":700}', 700],
    ]) {
      const storage = createStorage({ moyu_progress_legacy: raw });
      let disk = null;
      const invokeFn = async (cmd, args) => (cmd === 'load_reading_progress' ? disk : (disk = args.value));
      assert.equal(await loadReadingProgress('legacy', { storage, invokeFn }), expected);
      assert.equal(disk, expected);
      assert.equal(storage.getItem('moyu_progress_legacy'), null);
    }

    // 慢速写入期间用户又保存新位置：写盘按调用顺序完成，最终磁盘为新位置
    {
      const storage = createStorage();
      let disk = 100;
      let releaseFirst;
      let notifyStarted;
      const writes = [];
      const started = new Promise(resolve => { notifyStarted = resolve; });
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') return disk;
        writes.push(args.value);
        if (args.value === 500) {
          await new Promise(resolve => {
            releaseFirst = resolve;
            notifyStarted();
          });
        }
        disk = args.value;
      };
      const first = saveReadingProgress('ordered', 500, { storage, invokeFn });
      await started;
      const second = saveReadingProgress('ordered', 600, { storage, invokeFn });
      // 无需等待 IPC：最新值已同步落兜底
      assert.equal(JSON.parse(storage.getItem('moyu_progress_ordered')), 600);
      assert.deepEqual(writes, [500]);
      releaseFirst();
      await Promise.all([first, second]);
      assert.deepEqual(writes, [500, 600]);
      assert.equal(disk, 600);
      assert.equal(storage.getItem('moyu_progress_ordered'), null);
    }

    // 浏览器模式：仅本地读写，不触发 IPC
    {
      const storage = createStorage();
      await saveReadingProgress('browser', 0, { storage });
      assert.equal(await loadReadingProgress('browser', { storage }), 0);
      assert.equal(await loadReadingProgress('missing', { storage }), null);
    }

    // 磁盘有值且无兜底时直接返回磁盘值（含 0）
    for (const disk of [600, 0]) {
      const calls = [];
      const result = await loadReadingProgress('disk_only', {
        storage: createStorage(),
        invokeFn: async cmd => { calls.push(cmd); return disk; },
      });
      assert.equal(result, disk);
      assert.deepEqual(calls, ['load_reading_progress']);
    }

    // 非法值（NaN / Infinity / 空串 / 非字符串非数字）不得触发写入
    {
      const storage = createStorage();
      const calls = [];
      const invokeFn = async (cmd, args) => { calls.push({ cmd, args }); };
      for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '', {}, true]) {
        await saveReadingProgress('invalid_guard', invalid, { storage, invokeFn });
      }
      assert.deepEqual(calls, []);
      assert.equal(storage.getItem('moyu_progress_invalid_guard'), null);
    }
  } finally {
    console.error = originalError;
  }
  console.log('✅ Reading progress recovery, retry and ordering tests passed!\n');
}

test('Reading progress persistence and fallback', testReadingProgressRecovery);
