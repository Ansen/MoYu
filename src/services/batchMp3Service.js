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
  shouldCancel = null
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

  const usedNames = new Set();
  const result = {
    succeeded: [],
    skipped: [],
    failed: [],
    cancelled: false
  };

  const totalFiles = sources.length;

  for (let fileIdx = 0; fileIdx < totalFiles; fileIdx++) {
    if (shouldCancel?.()) {
      result.cancelled = true;
      break;
    }

    const source = sources[fileIdx];
    const basePercent = Math.round((fileIdx / Math.max(1, totalFiles)) * 100);

    if (source.ext === 'txt') {
      const stem = buildBatchMp3Stem({
        inputType,
        rootDirName,
        relativeDirs: source.relativeDirs,
        fileName: source.name
      });

      try {
        const text = await readTextFile(source.path);
        const tokens = textToMorseTokens(text, numberMode);
        if (!text.trim() || tokens.length === 0) {
          result.skipped.push({
            source: source.name,
            reason: '无有效摩尔斯字符'
          });
          continue;
        }

        const outFilename = allocateUniqueFilename(stem, 'mp3', usedNames);
        const targetFilePath = joinPath(outputDir, outFilename);

        onProgress?.({
          percent: basePercent,
          fileIndex: fileIdx + 1,
          totalFiles,
          currentItem: outFilename,
          succeededCount: result.succeeded.length,
          skippedCount: result.skipped.length,
          failedCount: result.failed.length
        });

        await exportMorseMp3File({
          text,
          wpm,
          freq,
          numberMode,
          enableMarkers,
          prefixMarker,
          suffixMarker,
          title: stem,
          includeLrc,
          bitrateKbps,
          targetFilePath
        });

        result.succeeded.push({
          source: source.name,
          outputName: outFilename,
          outputPath: targetFilePath
        });
      } catch (err) {
        result.failed.push({
          source: source.name,
          error: err?.message || String(err)
        });
      }
    } else {
      // EPUB: 逐章解析与导出
      let chapters = [];
      try {
        onProgress?.({
          percent: basePercent,
          fileIndex: fileIdx + 1,
          totalFiles,
          currentItem: `${source.name} (解析章节...)`,
          succeededCount: result.succeeded.length,
          skippedCount: result.skipped.length,
          failedCount: result.failed.length
        });

        chapters = await extractEpubChapters(
          source.path,
          inputType === 'file' ? selectedChapterIndices : null
        );
      } catch (err) {
        result.failed.push({
          source: source.name,
          error: err?.message || String(err)
        });
        continue;
      }

      if (!chapters || chapters.length === 0) {
        result.skipped.push({
          source: source.name,
          reason: 'EPUB 未解析到章节'
        });
        continue;
      }

      const chapterCount = chapters.length;
      const fileSpan = 100 / Math.max(1, totalFiles);

      for (let chIdx = 0; chIdx < chapterCount; chIdx++) {
        if (shouldCancel?.()) {
          result.cancelled = true;
          break;
        }

        const chapter = chapters[chIdx];
        const stem = buildBatchMp3Stem({
          inputType,
          rootDirName,
          relativeDirs: source.relativeDirs,
          fileName: source.name,
          chapterName: chapter.label
        });

        try {
          const tokens = textToMorseTokens(chapter.text || '', numberMode);
          if (!chapter.text?.trim() || tokens.length === 0) {
            result.skipped.push({
              source: `${source.name} · ${chapter.label}`,
              reason: '章节无有效摩尔斯字符'
            });
            continue;
          }

          const outFilename = allocateUniqueFilename(stem, 'mp3', usedNames);
          const targetFilePath = joinPath(outputDir, outFilename);
          const itemPercent = Math.min(
            99,
            Math.round(basePercent + ((chIdx + 0.5) / chapterCount) * fileSpan)
          );

          onProgress?.({
            percent: itemPercent,
            fileIndex: fileIdx + 1,
            totalFiles,
            chapterIndex: chIdx + 1,
            totalChapters: chapterCount,
            currentItem: outFilename,
            succeededCount: result.succeeded.length,
            skippedCount: result.skipped.length,
            failedCount: result.failed.length
          });

          await exportMorseMp3File({
            text: chapter.text,
            wpm,
            freq,
            numberMode,
            enableMarkers,
            prefixMarker,
            suffixMarker,
            title: stem,
            includeLrc,
            bitrateKbps,
            targetFilePath
          });

          result.succeeded.push({
            source: `${source.name} · ${chapter.label}`,
            outputName: outFilename,
            outputPath: targetFilePath
          });
        } catch (err) {
          result.failed.push({
            source: `${source.name} · ${chapter.label}`,
            error: err?.message || String(err)
          });
        }
      }
    }
  }

  onProgress?.({
    percent: result.cancelled ? Math.round((result.succeeded.length / Math.max(1, totalFiles)) * 100) : 100,
    fileIndex: totalFiles,
    totalFiles,
    currentItem: '',
    succeededCount: result.succeeded.length,
    skippedCount: result.skipped.length,
    failedCount: result.failed.length
  });

  return result;
}
