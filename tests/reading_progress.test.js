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
  console.error = () => {}; // 以下用例主动注入磁盘/IPC 错误。
  try {
    // 写失败后，即使磁盘仍有旧值或没有该书记录，也必须恢复最新进度。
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

      // 重启模块后只依靠持久化备用记录，也应恢复；补写失败时继续保留记录。
      const reloaded = await import(`../src/utils/store.js?recovery=${encodeURIComponent(newValue)}`);
      assert.equal(await reloaded.loadReadingProgress('recovery', options), newValue);
      assert.notEqual(storage.getItem('moyu_progress_recovery'), null);
      assert.equal(disk, oldValue);

      failWrites = false;
      assert.equal(await reloaded.loadReadingProgress('recovery', options), newValue);
      assert.equal(disk, newValue);
      assert.equal(storage.getItem('moyu_progress_recovery'), null);
      assert.equal(await loadReadingProgress('recovery', options), newValue);
    }

    // 新的成功保存必须淘汰之前失败的备用值。
    {
      const storage = createStorage({ moyu_progress_newer: '{"pending":true,"value":500}' });
      let disk = 100;
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') return disk;
        disk = args.value;
      };
      await saveReadingProgress('newer', 600, { storage, invokeFn });
      assert.equal(storage.getItem('moyu_progress_newer'), null);
      assert.equal(await loadReadingProgress('newer', { storage, invokeFn }), 600);
    }

    // 旧版的数字/CFI 备用记录可恢复；成功补写后不会再次覆盖后端新进度。
    for (const raw of ['0', '500', '"epubcfi(/6/4)"', 'epubcfi(/6/8)']) {
      const storage = createStorage({ moyu_progress_legacy: raw });
      let disk = null;
      const writes = [];
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') return disk;
        disk = args.value;
        writes.push(disk);
      };
      let expected;
      try { expected = JSON.parse(raw); } catch { expected = raw; }
      assert.equal(await loadReadingProgress('legacy', { storage, invokeFn }), expected);
      assert.equal(disk, expected);
      disk = 800;
      assert.equal(await loadReadingProgress('legacy', { storage, invokeFn }), 800);
      assert.deepEqual(writes, [expected]);
    }

    // 慢速补写期间用户又保存新位置：旧补写必须先完成，最终磁盘为新位置。
    {
      const storage = createStorage({ moyu_progress_ordered: '{"pending":true,"value":500}' });
      let disk = 100;
      let releaseRetry;
      let notifyStarted;
      const started = new Promise(resolve => { notifyStarted = resolve; });
      const writes = [];
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') return disk;
        writes.push(args.value);
        if (args.value === 500) {
          await new Promise(resolve => {
            releaseRetry = resolve;
            notifyStarted();
          });
        }
        disk = args.value;
      };
      const restored = loadReadingProgress('ordered', { storage, invokeFn });
      await started;
      const saved = saveReadingProgress('ordered', 600, { storage, invokeFn });
      // 无需 await 或微任务：前一个 IPC 还在等待时，最新记录就必须已持久化。
      assert.equal(JSON.parse(storage.getItem('moyu_progress_ordered')).value, 600);
      // 模拟原窗口被销毁：新模块只拿到持久化内容，也应恢复最新位置。
      const reopened = await import('../src/utils/store.js?window-reopened');
      const reopenedStorage = createStorage({
        moyu_progress_ordered: storage.getItem('moyu_progress_ordered'),
      });
      let reopenedValue;
      assert.equal(await reopened.loadReadingProgress('ordered', {
        storage: reopenedStorage,
        invokeFn: async (_cmd, args) => { reopenedValue = args.value; },
      }), 600);
      assert.equal(reopenedValue, 600);
      await Promise.resolve();
      assert.deepEqual(writes, [500]);
      releaseRetry();
      assert.equal(await restored, 500);
      await saved;
      assert.deepEqual(writes, [500, 600]);
      assert.equal(disk, 600);
      assert.equal(storage.getItem('moyu_progress_ordered'), null);
    }

    // 等待 IPC 时其他窗口写入了更新备用值，当前操作不能将其清除。
    {
      const storage = createStorage();
      await saveReadingProgress('other_window', 500, {
        storage,
        invokeFn: async () => {
          storage.setItem('moyu_progress_other_window', '{"pending":true,"value":700}');
        },
      });
      let recovered;
      assert.equal(await loadReadingProgress('other_window', {
        storage,
        invokeFn: async (_cmd, args) => { recovered = args.value; },
      }), 700);
      assert.equal(recovered, 700);
    }

    // 浏览器模式继续支持原有本地读写；异常记录不应被补写进后端。
    {
      const storage = createStorage();
      await saveReadingProgress('browser', 0, { storage });
      assert.equal(await loadReadingProgress('browser', { storage }), 0);
      assert.equal(storage.getItem('moyu_progress_browser'), null);
      storage.setItem('moyu_progress_invalid', '{"pending":true}');
      assert.equal(await loadReadingProgress('invalid', {
        storage,
        invokeFn: async cmd => {
          assert.equal(cmd, 'load_reading_progress');
          return 200;
        },
      }), 200);
    }

    // 配额失败后，后端成功保存的新值不能被旧 pending 倒灌；新模块也必须读到新值。
    {
      const storage = createStorage({ moyu_progress_quota: '{"pending":true,"value":500}' });
      storage.setItem = () => { throw new Error('QuotaExceededError'); };
      let disk = 100;
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') return disk;
        disk = args.value;
      };
      await saveReadingProgress('quota', 600, { storage, invokeFn });
      assert.equal(disk, 600);
      assert.equal(storage.getItem('moyu_progress_quota'), null);
      const reloaded = await import('../src/utils/store.js?quota-recovery');
      assert.equal(await reloaded.loadReadingProgress('quota', { storage, invokeFn }), 600);
      assert.equal(disk, 600);
    }

    // 配额失败的旧值清理仍须比较内容，保留另一窗口随后写入的新记录。
    {
      const storage = createStorage({ moyu_progress_quota_other: '{"pending":true,"value":500}' });
      const setItem = storage.setItem;
      storage.setItem = () => { throw new Error('QuotaExceededError'); };
      await saveReadingProgress('quota_other', 600, {
        storage,
        invokeFn: async () => {
          setItem('moyu_progress_quota_other', '{"pending":true,"value":700}');
        },
      });
      assert.equal(JSON.parse(storage.getItem('moyu_progress_quota_other')).value, 700);
    }

    // 同值连续保存也有不同版本；旧请求成功不能清掉仍在等待落盘的新版本。
    {
      const storage = createStorage();
      const requests = [];
      const invokeFn = () => new Promise(resolve => requests.push(resolve));
      const first = saveReadingProgress('same_value', 500, { storage, invokeFn });
      const firstRaw = storage.getItem('moyu_progress_same_value');
      await Promise.resolve();
      const second = saveReadingProgress('same_value', 500, { storage, invokeFn });
      const secondRaw = storage.getItem('moyu_progress_same_value');
      assert.notEqual(firstRaw, secondRaw);
      assert.equal(requests.length, 1);
      requests[0]();
      await first;
      assert.equal(storage.getItem('moyu_progress_same_value'), secondRaw);
      await Promise.resolve();
      requests[1]();
      await second;
      assert.equal(storage.getItem('moyu_progress_same_value'), null);
    }

    // 浏览器数据与桌面 pending 隔离，浏览器保存绝不能覆盖已有桌面位置。
    {
      const storage = createStorage({ moyu_progress_isolated: '{"pending":true,"value":700}' });
      const saved = saveReadingProgress('isolated', 500, { storage });
      assert.equal(storage.getItem('moyu_browser_progress_isolated'), '500');
      await saved;
      assert.equal(await loadReadingProgress('isolated', { storage }), 500);
      assert.equal(JSON.parse(storage.getItem('moyu_progress_isolated')).value, 700);
      const browserOnly = createStorage();
      await saveReadingProgress('browser_only', 100, { storage: browserOnly });
      const calls = [];
      assert.equal(await loadReadingProgress('browser_only', {
        storage: browserOnly,
        invokeFn: async cmd => { calls.push(cmd); return 600; },
      }), 600);
      assert.deepEqual(calls, ['load_reading_progress']);
    }

    // 旧版裸值来源不明时优先磁盘值（包括 0），不把它当作明确的待补写记录。
    for (const disk of [600, 0]) {
      const storage = createStorage({ moyu_progress_old_browser: '500' });
      const calls = [];
      assert.equal(await loadReadingProgress('old_browser', {
        storage,
        invokeFn: async cmd => { calls.push(cmd); return disk; },
      }), disk);
      assert.deepEqual(calls, ['load_reading_progress']);
      assert.equal(storage.getItem('moyu_progress_old_browser'), null);
    }

    // 迁移查询尚未返回时用户又保存新值，不得重新写入旧裸值。
    {
      const storage = createStorage({ moyu_progress_migrating: '500' });
      let releaseRead;
      let disk = null;
      const writes = [];
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') return new Promise(resolve => { releaseRead = resolve; });
        writes.push(args.value);
        disk = args.value;
      };
      const loaded = loadReadingProgress('migrating', { storage, invokeFn });
      await Promise.resolve();
      const saved = saveReadingProgress('migrating', 600, { storage, invokeFn });
      releaseRead(null);
      assert.equal(await loaded, 600);
      await saved;
      assert.deepEqual(writes, [600]);
      assert.equal(disk, 600);
    }

    // 非法值（NaN / Infinity / 空串 / 非字符串非数字）不得触发写入或把已有磁盘进度覆写为 null。
    {
      const storage = createStorage();
      let disk = 320;
      const calls = [];
      const invokeFn = async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'load_reading_progress') return disk;
        disk = args.value;
      };
      for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '', {}, true]) {
        await saveReadingProgress('invalid_guard', invalid, { storage, invokeFn });
      }
      assert.deepEqual(calls, []);
      assert.equal(disk, 320);
      assert.equal(storage.getItem('moyu_progress_invalid_guard'), null);
      assert.equal(storage.getItem('moyu_browser_progress_invalid_guard'), null);
    }

    // 非空磁盘读返回期间发生新保存时，必须返回最新 pending 值而非旧磁盘值，且不能清除 pending。
    {
      const storage = createStorage();
      let releaseRead;
      let disk = 100;
      const invokeFn = async (cmd, args) => {
        if (cmd === 'load_reading_progress') {
          return new Promise(resolve => { releaseRead = resolve; });
        }
        disk = args.value;
      };
      const loaded = loadReadingProgress('concurrent_nonnull', { storage, invokeFn });
      await Promise.resolve();
      const saved = saveReadingProgress('concurrent_nonnull', 600, { storage, invokeFn });
      releaseRead(100);
      assert.equal(await loaded, 600);
      await saved;
      assert.equal(disk, 600);
      assert.equal(storage.getItem('moyu_progress_concurrent_nonnull'), null);
    }
  } finally {
    console.error = originalError;
  }
  console.log('✅ Reading progress recovery, retry and ordering tests passed!\n');
}
