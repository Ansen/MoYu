import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportMorseMp3File } from '../src/services/audioExportService.js';
import {
  resolveBatchConcurrency,
  runBatchMp3Export
} from '../src/services/batchMp3Service.js';
import { extractEpubChapters } from '../src/utils/epubHelper.js';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createMockDoc(bodyText) {
  const body = {
    textContent: bodyText,
    cloneNode() {
      return {
        textContent: bodyText,
        querySelectorAll() {
          return [];
        }
      };
    }
  };
  return { body };
}

function createMockEpubBook(chaptersSpec, { onLoadStart, onLoadEnd, onUnload, onDestroy } = {}) {
  const spineItems = chaptersSpec.map((spec, idx) => ({
    index: idx,
    href: `ch${idx + 1}.xhtml`,
    label: spec.label
  }));

  const toc = spineItems.map((item) => ({
    id: `toc-${item.index}`,
    label: item.label,
    href: item.href
  }));

  const sections = chaptersSpec.map((spec, idx) => ({
    href: spineItems[idx].href,
    async load() {
      onLoadStart?.(idx);
      try {
        await delay(spec.loadDelayMs ?? 15);
        if (spec.loadError) {
          throw new Error(spec.loadError);
        }
        return createMockDoc(spec.text);
      } finally {
        onLoadEnd?.(idx);
      }
    },
    unload() {
      onUnload?.(idx);
    }
  }));

  return {
    ready: Promise.resolve(),
    loaded: {
      navigation: Promise.resolve({ toc }),
      spine: Promise.resolve({
        items: spineItems,
        get: (idx) => sections[idx] || null
      })
    },
    load() {},
    destroy() {
      onDestroy?.();
    }
  };
}

async function withMockTauriInvoke(invokeHandler, fn) {
  const prevWindow = globalThis.window;
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: invokeHandler
    }
  };
  try {
    return await fn();
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
}

async function testResolveBatchConcurrency() {
  assert.equal(resolveBatchConcurrency(1), 1);
  assert.equal(resolveBatchConcurrency(3), 3);
  assert.equal(resolveBatchConcurrency(4.9), 4);

  const defaultLimit = resolveBatchConcurrency(undefined);
  assert.ok(defaultLimit >= 2 && defaultLimit <= 4, `Expected default concurrency in [2, 4], got ${defaultLimit}`);
}

async function testExportMorseMp3LrcOverlap() {
  let mp3Active = false;
  let lrcStartedWhileMp3Active = false;
  const commands = [];

  await withMockTauriInvoke(async (cmd, args) => {
    commands.push({ cmd, path: args?.path });
    if (cmd === 'export_morse_mp3') {
      mp3Active = true;
      await delay(40);
      mp3Active = false;
      return;
    }
    if (cmd === 'save_companion_text') {
      if (mp3Active) {
        lrcStartedWhileMp3Active = true;
      }
      await delay(15);
      return;
    }
    throw new Error(`Unexpected IPC command: ${cmd}`);
  }, async () => {
    const start = performance.now();
    const ok = await exportMorseMp3File({
      text: 'CQ DE BA8BAK',
      wpm: 20,
      freq: 600,
      includeLrc: true,
      targetFilePath: '/tmp/out/test.mp3'
    });
    const elapsed = performance.now() - start;

    assert.equal(ok, true);
    assert.equal(lrcStartedWhileMp3Active, true, 'save_companion_text must overlap with export_morse_mp3');
    assert.ok(elapsed < 52, `Expected overlapped MP3(40ms)+LRC(15ms) < 52ms, got ${elapsed.toFixed(1)}ms`);
    assert.equal(commands.filter((c) => c.cmd === 'export_morse_mp3').length, 1);
    assert.equal(commands.filter((c) => c.cmd === 'save_companion_text').length, 1);
  });

  // LRC failure must remain non-fatal
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    await withMockTauriInvoke(async (cmd) => {
      if (cmd === 'export_morse_mp3') {
        await delay(10);
        return;
      }
      throw new Error('simulated LRC write failure');
    }, async () => {
      const ok = await exportMorseMp3File({
        text: 'CQ DE BA8BAK',
        includeLrc: true,
        targetFilePath: '/tmp/out/nonfatal.mp3'
      });
      assert.equal(ok, true);
    });
  } finally {
    console.warn = origWarn;
  }

  // includeLrc: false must not invoke save_companion_text
  const noLrcCommands = [];
  await withMockTauriInvoke(async (cmd) => {
    noLrcCommands.push(cmd);
    await delay(5);
  }, async () => {
    const ok = await exportMorseMp3File({
      text: 'CQ DE BA8BAK',
      includeLrc: false,
      targetFilePath: '/tmp/out/no_lrc.mp3'
    });
    assert.equal(ok, true);
    assert.deepEqual(noLrcCommands, ['export_morse_mp3']);
  });
}

async function testExtractEpubChaptersConcurrencyAndOrdering() {
  const chapterCount = 12;
  const spec = Array.from({ length: chapterCount }, (_, idx) => ({
    label: `Chapter ${idx + 1}`,
    text: `CQ ${idx + 1} DE BA8BAK`,
    // Earlier chapters take slightly longer to force out-of-order completion
    loadDelayMs: 12 + ((chapterCount - idx) % 4) * 6
  }));

  let activeLoads = 0;
  let peakLoads = 0;
  const unloaded = new Set();
  let destroyed = false;

  const chapters = await extractEpubChapters('/mock/book.epub', null, {
    concurrency: 4,
    readFile: async () => new Uint8Array([1, 2, 3]),
    createBook: () =>
      createMockEpubBook(spec, {
        onLoadStart: () => {
          activeLoads += 1;
          peakLoads = Math.max(peakLoads, activeLoads);
        },
        onLoadEnd: () => {
          activeLoads -= 1;
        },
        onUnload: (idx) => unloaded.add(idx),
        onDestroy: () => {
          assert.equal(activeLoads, 0, 'book.destroy must not run while section loads are still active');
          destroyed = true;
        }
      })
  });

  assert.equal(chapters.length, chapterCount);
  assert.ok(peakLoads > 1, `Expected concurrent EPUB loading (peak > 1), got ${peakLoads}`);
  assert.ok(peakLoads <= 4, `Expected EPUB loading capped at 4, got ${peakLoads}`);
  assert.equal(unloaded.size, chapterCount, 'Every loaded EPUB section must be unloaded');
  assert.equal(destroyed, true, 'book.destroy must be called');

  for (let i = 0; i < chapterCount; i++) {
    assert.equal(chapters[i].index, i);
    assert.equal(chapters[i].label, `Chapter ${i + 1}`);
    assert.equal(chapters[i].text, `CQ ${i + 1} DE BA8BAK`);
  }

  // Selected indices passed out of order still return in original spine order
  const selected = await extractEpubChapters('/mock/book.epub', [9, 2, 5, 2], {
    concurrency: 4,
    readFile: async () => new Uint8Array([1, 2, 3]),
    createBook: () => createMockEpubBook(spec)
  });
  assert.deepEqual(selected.map((c) => c.index), [2, 5, 9]);

  // Error path still unloads all started sections before destroying the book
  const errorSpec = Array.from({ length: 6 }, (_, idx) => ({
    label: `Ch ${idx + 1}`,
    text: `CQ ${idx + 1}`,
    loadDelayMs: idx === 1 ? 5 : 20,
    loadError: idx === 1 ? 'corrupt chapter' : null
  }));
  let errActive = 0;
  const errStarted = new Set();
  const errUnloaded = new Set();
  let errDestroyed = false;

  await assert.rejects(
    () =>
      extractEpubChapters('/mock/bad.epub', null, {
        concurrency: 3,
        readFile: async () => new Uint8Array([1]),
        createBook: () =>
          createMockEpubBook(errorSpec, {
            onLoadStart: (idx) => {
              errActive += 1;
              errStarted.add(idx);
            },
            onLoadEnd: () => {
              errActive -= 1;
            },
            onUnload: (idx) => errUnloaded.add(idx),
            onDestroy: () => {
              assert.equal(errActive, 0, 'book.destroy must wait for in-flight loads to settle on error');
              errDestroyed = true;
            }
          })
      }),
    /corrupt chapter/
  );
  assert.equal(errDestroyed, true);
  assert.deepEqual([...errUnloaded].sort((a, b) => a - b), [...errStarted].sort((a, b) => a - b));
}

async function testRunBatchMp3DeterministicTxtAndConcurrency() {
  const sources = [
    { path: '/in/a/lesson.txt', name: 'lesson.txt', ext: 'txt', relativeDirs: [] },
    { path: '/in/b/Lesson.txt', name: 'Lesson.txt', ext: 'txt', relativeDirs: [] },
    { path: '/in/empty.txt', name: 'empty.txt', ext: 'txt', relativeDirs: [] },
    { path: '/in/read_err.txt', name: 'read_err.txt', ext: 'txt', relativeDirs: [] },
    { path: '/in/c/LESSON.txt', name: 'LESSON.txt', ext: 'txt', relativeDirs: [] },
    { path: '/in/export_err.txt', name: 'export_err.txt', ext: 'txt', relativeDirs: [] },
    { path: '/in/non_morse.txt', name: 'non_morse.txt', ext: 'txt', relativeDirs: [] },
    { path: '/in/final.txt', name: 'final.txt', ext: 'txt', relativeDirs: [] }
  ];

  const fileContents = new Map([
    ['/in/a/lesson.txt', 'CQ DE A1'],
    ['/in/b/Lesson.txt', 'CQ DE B2'],
    ['/in/empty.txt', '   '],
    ['/in/c/LESSON.txt', 'CQ DE C3'],
    ['/in/export_err.txt', 'CQ DE ERR'],
    ['/in/non_morse.txt', '纯中文无电码'],
    ['/in/final.txt', 'CQ DE FINAL']
  ]);

  async function runWithConcurrency(concurrency) {
    let activeExports = 0;
    let peakExports = 0;
    const progressEvents = [];

    const result = await runBatchMp3Export({
      sources,
      inputType: 'file',
      outputDir: '/out',
      concurrency,
      onProgress: (p) => progressEvents.push(p),
      readTextFileFn: async (path) => {
        await delay(5);
        if (path === '/in/read_err.txt') {
          throw new Error('permission denied');
        }
        return fileContents.get(path);
      },
      exportMorseMp3FileFn: async ({ targetFilePath }) => {
        activeExports += 1;
        peakExports = Math.max(peakExports, activeExports);
        try {
          // Vary latency so earlier items finish after later items
          const ms = targetFilePath.includes('lesson.mp3') ? 35 : 10;
          await delay(ms);
          if (targetFilePath.includes('export_err.mp3')) {
            throw new Error('encoder failed');
          }
          return true;
        } finally {
          activeExports -= 1;
        }
      }
    });

    return { result, peakExports, progressEvents };
  }

  const seq = await runWithConcurrency(1);
  const par = await runWithConcurrency(4);

  assert.equal(seq.peakExports, 1);
  assert.ok(par.peakExports > 1, `Expected concurrent TXT exports (peak > 1), got ${par.peakExports}`);
  assert.ok(par.peakExports <= 4, `Expected TXT export peak <= 4, got ${par.peakExports}`);

  assert.deepEqual(par.result, seq.result, 'Concurrent TXT batch result must match sequential baseline exactly');
  assert.deepEqual(
    par.result.succeeded.map((s) => s.outputName),
    ['lesson.mp3', 'Lesson (2).mp3', 'LESSON (3).mp3', 'final.mp3']
  );
  assert.deepEqual(
    par.result.skipped.map((s) => s.source),
    ['empty.txt', 'non_morse.txt']
  );
  assert.deepEqual(
    par.result.failed.map((f) => f.source),
    ['read_err.txt', 'export_err.txt']
  );

  // Verify monotonic progress
  for (let i = 1; i < par.progressEvents.length; i++) {
    assert.ok(
      par.progressEvents[i].percent >= par.progressEvents[i - 1].percent,
      `Progress percent must be monotonic: ${par.progressEvents[i - 1].percent} -> ${par.progressEvents[i].percent}`
    );
  }
  assert.equal(par.progressEvents[par.progressEvents.length - 1].percent, 100);
}

async function testRunBatchMp3DeterministicEpubAndConcurrency() {
  const sources = [{ path: '/in/book.epub', name: 'book.epub', ext: 'epub', relativeDirs: [] }];
  const mockChapters = [
    { index: 0, label: 'Intro', text: 'CQ DE CH0' },
    { index: 1, label: 'intro', text: 'CQ DE CH1' },
    { index: 2, label: 'Cover', text: '纯中文封面' },
    { index: 3, label: 'FailCh', text: 'CQ DE FAIL' },
    { index: 4, label: 'Ch 5', text: 'CQ DE CH5' },
    { index: 5, label: 'Ch 6', text: 'CQ DE CH6' }
  ];

  async function runWithConcurrency(concurrency) {
    let activeExports = 0;
    let peakExports = 0;
    let receivedExtractConcurrency = null;
    const progressEvents = [];

    const result = await runBatchMp3Export({
      sources,
      inputType: 'file',
      outputDir: '/out',
      concurrency,
      onProgress: (p) => progressEvents.push(p),
      extractEpubChaptersFn: async (_path, _indices, cap) => {
        receivedExtractConcurrency = cap;
        await delay(5);
        return mockChapters;
      },
      exportMorseMp3FileFn: async ({ targetFilePath }) => {
        activeExports += 1;
        peakExports = Math.max(peakExports, activeExports);
        try {
          const ms = targetFilePath.includes('Intro.mp3') ? 35 : 10;
          await delay(ms);
          if (targetFilePath.includes('FailCh.mp3')) {
            throw new Error('chapter encode error');
          }
          return true;
        } finally {
          activeExports -= 1;
        }
      }
    });

    return { result, peakExports, receivedExtractConcurrency, progressEvents };
  }

  const seq = await runWithConcurrency(1);
  const par = await runWithConcurrency(4);

  assert.equal(par.receivedExtractConcurrency, 4);
  assert.ok(par.peakExports > 1 && par.peakExports <= 4, `Expected EPUB export peak in (1, 4], got ${par.peakExports}`);
  assert.deepEqual(par.result, seq.result, 'Concurrent EPUB batch result must match sequential baseline exactly');
  assert.deepEqual(
    par.result.succeeded.map((s) => s.outputName),
    ['book-Intro.mp3', 'book-intro (2).mp3', 'book-Ch 5.mp3', 'book-Ch 6.mp3']
  );
  assert.equal(par.result.skipped.length, 1);
  assert.equal(par.result.failed.length, 1);

  for (let i = 1; i < par.progressEvents.length; i++) {
    assert.ok(par.progressEvents[i].percent >= par.progressEvents[i - 1].percent);
  }
}

async function testCancellationSafety() {
  const sources = Array.from({ length: 12 }, (_, idx) => ({
    path: `/in/item_${idx + 1}.txt`,
    name: `item_${idx + 1}.txt`,
    ext: 'txt',
    relativeDirs: []
  }));

  let cancelled = false;
  let startedCount = 0;
  let activeCount = 0;

  const result = await runBatchMp3Export({
    sources,
    inputType: 'file',
    outputDir: '/out',
    concurrency: 3,
    shouldCancel: () => cancelled,
    readTextFileFn: async () => 'CQ DE CANCEL TEST',
    exportMorseMp3FileFn: async () => {
      startedCount += 1;
      activeCount += 1;
      if (startedCount >= 3) {
        // Trigger cancel once the first wave of 3 workers is in flight
        cancelled = true;
      }
      await delay(25);
      activeCount -= 1;
      return true;
    }
  });

  assert.equal(result.cancelled, true, 'Result must report cancelled: true');
  assert.equal(activeCount, 0, 'All in-flight exports must settle before runBatchMp3Export resolves');
  assert.equal(startedCount, 3, `Expected only first wave (3 items) to start, got ${startedCount}`);
  assert.equal(result.succeeded.length, 3, 'Settled in-flight items must be recorded in succeeded');
  assert.equal(result.failed.length, 0);
}

async function testBenchmarkSpeedup() {
  const itemCount = 12;
  const mp3LatencyMs = 40;
  const lrcLatencyMs = 10;
  const chapterLoadLatencyMs = 15;

  const txtSources = Array.from({ length: itemCount }, (_, idx) => ({
    path: `/bench/file_${String(idx + 1).padStart(2, '0')}.txt`,
    name: `file_${String(idx + 1).padStart(2, '0')}.txt`,
    ext: 'txt',
    relativeDirs: []
  }));

  const epubChapterSpec = Array.from({ length: itemCount }, (_, idx) => ({
    label: `Chapter ${idx + 1}`,
    text: `CQ DE BENCH ${idx + 1}`,
    loadDelayMs: chapterLoadLatencyMs
  }));

  const encoder = new TextEncoder();
  const sampleTxtBytes = encoder.encode('CQ DE BA8BAK 599');

  async function measureTxtBatch(concurrency) {
    let activeMp3 = 0;
    let peakMp3 = 0;
    const start = performance.now();

    const result = await withMockTauriInvoke(async (cmd) => {
      if (cmd === 'plugin:fs|read_text_file') {
        await delay(2);
        return sampleTxtBytes;
      }
      if (cmd === 'export_morse_mp3') {
        activeMp3 += 1;
        peakMp3 = Math.max(peakMp3, activeMp3);
        await delay(mp3LatencyMs);
        activeMp3 -= 1;
        return;
      }
      if (cmd === 'save_companion_text') {
        await delay(lrcLatencyMs);
        return;
      }
      throw new Error(`Unexpected IPC command: ${cmd}`);
    }, () =>
      runBatchMp3Export({
        sources: txtSources,
        inputType: 'file',
        outputDir: '/bench/out',
        concurrency,
        settings: { includeLrc: true }
      })
    );

    const elapsedMs = performance.now() - start;
    assert.equal(result.succeeded.length, itemCount);
    return { elapsedMs, peakMp3 };
  }

  async function measureEpubBatch(concurrency) {
    let activeMp3 = 0;
    let peakMp3 = 0;
    const start = performance.now();

    const result = await withMockTauriInvoke(async (cmd) => {
      if (cmd === 'export_morse_mp3') {
        activeMp3 += 1;
        peakMp3 = Math.max(peakMp3, activeMp3);
        await delay(mp3LatencyMs);
        activeMp3 -= 1;
        return;
      }
      if (cmd === 'save_companion_text') {
        await delay(lrcLatencyMs);
        return;
      }
      throw new Error(`Unexpected IPC command: ${cmd}`);
    }, () =>
      runBatchMp3Export({
        sources: [{ path: '/bench/book.epub', name: 'book.epub', ext: 'epub', relativeDirs: [] }],
        inputType: 'file',
        outputDir: '/bench/out',
        concurrency,
        settings: { includeLrc: true },
        extractEpubChaptersFn: (filePath, selectedIndices, cap) =>
          extractEpubChapters(filePath, selectedIndices, {
            concurrency: cap,
            readFile: async () => new Uint8Array([1, 2, 3]),
            createBook: () => createMockEpubBook(epubChapterSpec)
          })
      })
    );

    const elapsedMs = performance.now() - start;
    assert.equal(result.succeeded.length, itemCount);
    return { elapsedMs, peakMp3 };
  }

  const txtSeq = await measureTxtBatch(1);
  const txtPar = await measureTxtBatch(4);
  const txtSpeedup = txtSeq.elapsedMs / txtPar.elapsedMs;

  const epubSeq = await measureEpubBatch(1);
  const epubPar = await measureEpubBatch(4);
  const epubSpeedup = epubSeq.elapsedMs / epubPar.elapsedMs;

  console.log(
    `  [Benchmark] 12 TXT:  seq=${txtSeq.elapsedMs.toFixed(1)}ms vs par(4)=${txtPar.elapsedMs.toFixed(1)}ms (${txtSpeedup.toFixed(2)}x speedup, peak=${txtPar.peakMp3})`
  );
  console.log(
    `  [Benchmark] 12 EPUB: seq=${epubSeq.elapsedMs.toFixed(1)}ms vs par(4)=${epubPar.elapsedMs.toFixed(1)}ms (${epubSpeedup.toFixed(2)}x speedup, peak=${epubPar.peakMp3})`
  );

  assert.ok(txtPar.peakMp3 > 1 && txtPar.peakMp3 <= 4);
  assert.ok(epubPar.peakMp3 > 1 && epubPar.peakMp3 <= 4);
  assert.ok(txtSpeedup >= 2.5, `Expected >= 2.5x TXT speedup, got ${txtSpeedup.toFixed(2)}x`);
  assert.ok(epubSpeedup >= 2.5, `Expected >= 2.5x EPUB speedup, got ${epubSpeedup.toFixed(2)}x`);
}

export async function testBatchMp3Concurrency() {
  console.log('--- Running Batch MP3 Bounded Concurrency & EPUB Loading Tests ---');
  await testResolveBatchConcurrency();
  await testExportMorseMp3LrcOverlap();
  await testExtractEpubChaptersConcurrencyAndOrdering();
  await testRunBatchMp3DeterministicTxtAndConcurrency();
  await testRunBatchMp3DeterministicEpubAndConcurrency();
  await testCancellationSafety();
  await testBenchmarkSpeedup();
  console.log('✓ All Batch MP3 bounded concurrency, cancellation, and benchmark tests passed!\n');
}

test('Batch MP3 bounded concurrency', testBatchMp3Concurrency);
