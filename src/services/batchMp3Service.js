import { readDir, readTextFile } from '@tauri-apps/plugin-fs';
import { extractEpubChapters } from '../utils/epubHelper.js';
import { textToMorseTokens } from '../utils/morseCode.js';
import { exportMorseMp3File } from './audioExportService.js';
import {
  allocateUniqueFilename,
  buildBatchMp3Stem,
  getPathBasename,
  joinPath
} from '../utils/batchNaming.js';

function isSupportedSourceName(name) {
  const lower = String(name || '').toLowerCase();
  return lower.endsWith('.txt') || lower.endsWith('.epub');
}

function getSourceExt(name) {
  return String(name || '').toLowerCase().endsWith('.epub') ? 'epub' : 'txt';
}

function compareNatural(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, {
    numeric: true,
    sensitivity: 'base'
  });
}

/**
 * 扫描给定文件（支持多选）或目录，收集待转换的 .txt / .epub 源文件列表
 * @param {object} params
 * @param {string|string[]} [params.inputPath]
 * @param {string[]|null} [params.inputPaths]
 * @param {'file'|'folder'} params.inputType
 * @param {boolean} params.recursive
 * @returns {Promise<Array<{ path: string, name: string, ext: 'txt'|'epub', relativeDirs: string[] }>>}
 */
export async function scanBatchSources({ inputPath, inputPaths = null, inputType = 'file', recursive = false }) {
  if (inputType === 'file') {
    const rawPaths = Array.isArray(inputPaths) && inputPaths.length > 0
      ? inputPaths
      : (Array.isArray(inputPath) ? inputPath : (inputPath ? [inputPath] : []));
    const uniquePaths = [];
    const seen = new Set();
    for (const p of rawPaths) {
      const normalized = String(p || '').trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      uniquePaths.push(normalized);
    }
    if (uniquePaths.length === 0) return [];

    const collected = uniquePaths.map((filePath) => {
      const name = getPathBasename(filePath);
      if (!isSupportedSourceName(name)) {
        throw new Error('仅支持 .txt 或 .epub 文件');
      }
      return {
        path: filePath,
        name,
        ext: getSourceExt(name),
        relativeDirs: []
      };
    });

    if (collected.length > 1) {
      collected.sort((a, b) => compareNatural(a.name, b.name));
    }
    return collected;
  }

  if (!inputPath) return [];

  const collected = [];

  async function walkDir(dirPath, relativeDirs) {
    const entries = await readDir(dirPath);
    const files = entries
      .filter((entry) => entry && entry.isFile && isSupportedSourceName(entry.name))
      .sort((a, b) => compareNatural(a.name, b.name));

    for (const fileEntry of files) {
      collected.push({
        path: joinPath(dirPath, fileEntry.name),
        name: fileEntry.name,
        ext: getSourceExt(fileEntry.name),
        relativeDirs
      });
    }

    if (recursive) {
      const subDirs = entries
        .filter((entry) => entry && entry.isDirectory && !entry.isSymlink && entry.name)
        .sort((a, b) => compareNatural(a.name, b.name));

      for (const dirEntry of subDirs) {
        await walkDir(joinPath(dirPath, dirEntry.name), [...relativeDirs, dirEntry.name]);
      }
    }
  }

  await walkDir(inputPath, []);
  return collected;
}

const MIN_BATCH_CONCURRENCY = 2;
const MAX_BATCH_CONCURRENCY = 4;

/**
 * 解析批量导出的并发上限：未显式指定时基于 CPU 核心数并限制在 [2, 4] 安全区间
 * @param {number|null|undefined} concurrency
 * @returns {number}
 */
export function resolveBatchConcurrency(concurrency) {
  if (concurrency !== undefined && concurrency !== null) {
    const parsed = Number(concurrency);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.floor(parsed);
    }
  }
  const cores = typeof navigator !== 'undefined' ? Number(navigator.hardwareConcurrency) : 0;
  if (!Number.isFinite(cores) || cores <= 0) {
    return MIN_BATCH_CONCURRENCY;
  }
  return Math.min(MAX_BATCH_CONCURRENCY, Math.max(MIN_BATCH_CONCURRENCY, Math.floor(cores)));
}

function flushIndexedSlots(slots, result) {
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (!slot) continue;
    if (slot.kind === 'succeeded') {
      result.succeeded.push(slot.entry);
    } else if (slot.kind === 'skipped') {
      result.skipped.push(slot.entry);
    } else if (slot.kind === 'failed') {
      result.failed.push(slot.entry);
    }
  }
}

/**
 * 执行批量转 MP3 导出任务
 * @param {object} params
 * @returns {Promise<{ succeeded: Array, skipped: Array, failed: Array, cancelled: boolean }>}
 */
export async function runBatchMp3Export({
  sources = [],
  inputType = 'file',
  rootDirName = '',
  outputDir,
  selectedChapterIndices = null,
  settings = {},
  onProgress = null,
  shouldCancel = null,
  concurrency = undefined,
  readTextFileFn = readTextFile,
  extractEpubChaptersFn = extractEpubChapters,
  exportMorseMp3FileFn = exportMorseMp3File
}) {
  if (!outputDir) {
    throw new Error('请选择输出目录');
  }

  const {
    wpm = 20,
    freq = 400,
    numberMode = 'long',
    enableMarkers = false,
    prefixMarker = '===',
    suffixMarker = 'iii',
    includeLrc = true,
    bitrateKbps = 96
  } = settings;

  const maxConcurrency = resolveBatchConcurrency(concurrency);
  const usedNames = new Set();
  const result = {
    succeeded: [],
    skipped: [],
    failed: [],
    cancelled: false
  };

  let succeededCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let lastPercent = 0;

  function emitProgress(payload) {
    const clampedPercent = Math.min(100, Math.max(lastPercent, payload.percent ?? 0));
    lastPercent = clampedPercent;
    onProgress?.({
      ...payload,
      percent: clampedPercent,
      succeededCount,
      skippedCount,
      failedCount
    });
  }

  const totalFiles = sources.length;
  let fileIdx = 0;

  while (fileIdx < totalFiles) {
    if (shouldCancel?.()) {
      result.cancelled = true;
      break;
    }

    const source = sources[fileIdx];

    if (source.ext === 'txt') {
      // 收集连续的 TXT 源文件并作为一个批次进行预读、命名分配与有界并发导出
      const runStartIdx = fileIdx;
      const txtRun = [];
      while (fileIdx < totalFiles && sources[fileIdx].ext === 'txt') {
        txtRun.push({ source: sources[fileIdx], fileIdx });
        fileIdx += 1;
      }

      const readResults = new Array(txtRun.length);
      const readWorkerCount = Math.min(maxConcurrency, txtRun.length);
      let nextReadIdx = 0;

      const readWorkers = Array.from({ length: readWorkerCount }, async () => {
        while (true) {
          if (shouldCancel?.()) {
            result.cancelled = true;
            break;
          }
          const idx = nextReadIdx++;
          if (idx >= txtRun.length) break;

          const item = txtRun[idx];
          try {
            const text = await readTextFileFn(item.source.path);
            readResults[idx] = { ok: true, text };
          } catch (err) {
            readResults[idx] = { ok: false, error: err?.message || String(err) };
          }
        }
      });

      await Promise.all(readWorkers);

      const slots = new Array(txtRun.length);
      const exportJobs = [];
      let completedInRun = 0;

      for (let i = 0; i < txtRun.length; i++) {
        const readOutcome = readResults[i];
        if (!readOutcome) continue;

        const { source: txtSource, fileIdx: origFileIdx } = txtRun[i];
        const stem = buildBatchMp3Stem({
          inputType,
          rootDirName,
          relativeDirs: txtSource.relativeDirs,
          fileName: txtSource.name
        });

        if (!readOutcome.ok) {
          slots[i] = {
            kind: 'failed',
            entry: {
              source: txtSource.name,
              error: readOutcome.error
            }
          };
          failedCount += 1;
          completedInRun += 1;
          continue;
        }

        const text = readOutcome.text;
        const tokens = textToMorseTokens(text, numberMode);
        if (!text.trim() || tokens.length === 0) {
          slots[i] = {
            kind: 'skipped',
            entry: {
              source: txtSource.name,
              reason: '无有效摩尔斯字符'
            }
          };
          skippedCount += 1;
          completedInRun += 1;
          continue;
        }

        const outFilename = allocateUniqueFilename(stem, 'mp3', usedNames);
        const targetFilePath = joinPath(outputDir, outFilename);
        exportJobs.push({
          slotIndex: i,
          fileIdx: origFileIdx,
          sourceName: txtSource.name,
          stem,
          text,
          outFilename,
          targetFilePath
        });
      }

      if (!result.cancelled && exportJobs.length > 0) {
        const exportWorkerCount = Math.min(maxConcurrency, exportJobs.length);
        let nextJobIdx = 0;

        const exportWorkers = Array.from({ length: exportWorkerCount }, async () => {
          while (true) {
            if (shouldCancel?.()) {
              result.cancelled = true;
              break;
            }
            const jobIdx = nextJobIdx++;
            if (jobIdx >= exportJobs.length) break;

            const job = exportJobs[jobIdx];
            const startPercent = Math.min(
              99,
              Math.round(((runStartIdx + completedInRun) / Math.max(1, totalFiles)) * 100)
            );
            emitProgress({
              percent: startPercent,
              fileIndex: Math.min(totalFiles, runStartIdx + completedInRun + 1),
              totalFiles,
              currentItem: job.outFilename
            });

            try {
              await exportMorseMp3FileFn({
                text: job.text,
                wpm,
                freq,
                numberMode,
                enableMarkers,
                prefixMarker,
                suffixMarker,
                title: job.stem,
                includeLrc,
                bitrateKbps,
                targetFilePath: job.targetFilePath
              });

              slots[job.slotIndex] = {
                kind: 'succeeded',
                entry: {
                  source: job.sourceName,
                  outputName: job.outFilename,
                  outputPath: job.targetFilePath
                }
              };
              succeededCount += 1;
            } catch (err) {
              slots[job.slotIndex] = {
                kind: 'failed',
                entry: {
                  source: job.sourceName,
                  error: err?.message || String(err)
                }
              };
              failedCount += 1;
            } finally {
              completedInRun += 1;
              const donePercent = Math.min(
                99,
                Math.round(((runStartIdx + completedInRun) / Math.max(1, totalFiles)) * 100)
              );
              emitProgress({
                percent: donePercent,
                fileIndex: Math.min(totalFiles, runStartIdx + completedInRun),
                totalFiles,
                currentItem: job.outFilename
              });
            }
          }
        });

        await Promise.all(exportWorkers);
      }

      flushIndexedSlots(slots, result);
      if (result.cancelled) break;
    } else {
      // EPUB: 并发解析章节 + 同步命名分配 + 有界并发导出
      const epubFileIdx = fileIdx;
      fileIdx += 1;
      const basePercent = Math.round((epubFileIdx / Math.max(1, totalFiles)) * 100);

      let chapters = [];
      try {
        emitProgress({
          percent: basePercent,
          fileIndex: epubFileIdx + 1,
          totalFiles,
          currentItem: `${source.name} (解析章节...)`
        });

        chapters = await extractEpubChaptersFn(
          source.path,
          inputType === 'file' ? selectedChapterIndices : null,
          maxConcurrency
        );
      } catch (err) {
        result.failed.push({
          source: source.name,
          error: err?.message || String(err)
        });
        failedCount += 1;
        continue;
      }

      if (shouldCancel?.()) {
        result.cancelled = true;
        break;
      }

      if (!chapters || chapters.length === 0) {
        result.skipped.push({
          source: source.name,
          reason: 'EPUB 未解析到章节'
        });
        skippedCount += 1;
        continue;
      }

      const chapterCount = chapters.length;
      const fileSpan = 100 / Math.max(1, totalFiles);
      const slots = new Array(chapterCount);
      const exportJobs = [];
      let completedChapters = 0;

      for (let chIdx = 0; chIdx < chapterCount; chIdx++) {
        const chapter = chapters[chIdx];
        const stem = buildBatchMp3Stem({
          inputType,
          rootDirName,
          relativeDirs: source.relativeDirs,
          fileName: source.name,
          chapterName: chapter.label
        });

        const tokens = textToMorseTokens(chapter.text || '', numberMode);
        if (!chapter.text?.trim() || tokens.length === 0) {
          slots[chIdx] = {
            kind: 'skipped',
            entry: {
              source: `${source.name} · ${chapter.label}`,
              reason: '章节无有效摩尔斯字符'
            }
          };
          skippedCount += 1;
          completedChapters += 1;
          continue;
        }

        const outFilename = allocateUniqueFilename(stem, 'mp3', usedNames);
        const targetFilePath = joinPath(outputDir, outFilename);
        exportJobs.push({
          slotIndex: chIdx,
          chapterLabel: chapter.label,
          text: chapter.text,
          stem,
          outFilename,
          targetFilePath
        });
      }

      if (exportJobs.length > 0) {
        const exportWorkerCount = Math.min(maxConcurrency, exportJobs.length);
        let nextJobIdx = 0;

        const exportWorkers = Array.from({ length: exportWorkerCount }, async () => {
          while (true) {
            if (shouldCancel?.()) {
              result.cancelled = true;
              break;
            }
            const jobIdx = nextJobIdx++;
            if (jobIdx >= exportJobs.length) break;

            const job = exportJobs[jobIdx];
            const itemPercent = Math.min(
              99,
              Math.round(basePercent + ((completedChapters + 0.5) / chapterCount) * fileSpan)
            );
            emitProgress({
              percent: itemPercent,
              fileIndex: epubFileIdx + 1,
              totalFiles,
              chapterIndex: Math.min(chapterCount, completedChapters + 1),
              totalChapters: chapterCount,
              currentItem: job.outFilename
            });

            try {
              await exportMorseMp3FileFn({
                text: job.text,
                wpm,
                freq,
                numberMode,
                enableMarkers,
                prefixMarker,
                suffixMarker,
                title: job.stem,
                includeLrc,
                bitrateKbps,
                targetFilePath: job.targetFilePath
              });

              slots[job.slotIndex] = {
                kind: 'succeeded',
                entry: {
                  source: `${source.name} · ${job.chapterLabel}`,
                  outputName: job.outFilename,
                  outputPath: job.targetFilePath
                }
              };
              succeededCount += 1;
            } catch (err) {
              slots[job.slotIndex] = {
                kind: 'failed',
                entry: {
                  source: `${source.name} · ${job.chapterLabel}`,
                  error: err?.message || String(err)
                }
              };
              failedCount += 1;
            } finally {
              completedChapters += 1;
              const donePercent = Math.min(
                99,
                Math.round(basePercent + (completedChapters / chapterCount) * fileSpan)
              );
              emitProgress({
                percent: donePercent,
                fileIndex: epubFileIdx + 1,
                totalFiles,
                chapterIndex: Math.min(chapterCount, completedChapters),
                totalChapters: chapterCount,
                currentItem: job.outFilename
              });
            }
          }
        });

        await Promise.all(exportWorkers);
      }

      flushIndexedSlots(slots, result);
      if (result.cancelled) break;
    }
  }

  emitProgress({
    percent: result.cancelled ? Math.round((result.succeeded.length / Math.max(1, totalFiles)) * 100) : 100,
    fileIndex: totalFiles,
    totalFiles,
    currentItem: ''
  });

  return result;
}
