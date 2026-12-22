import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';
import { generateTelegramPages } from '../utils/morse/structuredRandom';
import { formatEpubChapterHtml } from '../utils/epubHelper';
import { sanitizeFilename } from '../utils/runtime';

/** 生成并导出多章节 EPUB 电子书 */
export async function exportEpubPractice({
  exportPages,
  presetMode,
  effectiveLength,
  effectiveMaxDigits,
  effectiveGroupCount,
  includeCallsignSuffix,
  pool,
  noAdjacentDup,
  digitSlots = null,
  epubStartMarker = '',
  epubEndMarker = '',
  title,
  t,
  onProgress,
  generatedPages: pregeneratedPages,
  targetFilePath = null,
  authorizedSourcePath = null
}) {
  const pages = Array.isArray(pregeneratedPages) && pregeneratedPages.length > 0
    ? pregeneratedPages
    : generateTelegramPages({
      pageCount: exportPages,
      presetMode,
      charsPerGroup: effectiveLength,
      maxDigitsPerGroup: effectiveMaxDigits,
      groupCount: effectiveGroupCount,
      includeCallsignSuffix,
      pool,
      noAdjacentDup,
      digitSlots,
      onPageProgress: (current, total) => {
        onProgress?.({
          current,
          total,
          percent: Math.min(80, Math.round(5 + (current / total) * 75)),
          text: (t('generator.epubExport.generating') || '正在生成第 {current} / {total} 页...')
            .replace('{current}', current)
            .replace('{total}', total)
        });
      }
    });

  const chapters = pages.map((groups) => formatEpubChapterHtml({
    groups: groups || [],
    startMarker: epubStartMarker,
    endMarker: epubEndMarker
  }));

  let filePath = targetFilePath;
  if (!filePath) {
    filePath = await save({
      filters: [{ name: 'EPUB', extensions: ['epub'] }],
      defaultPath: `${sanitizeFilename(title)}.epub`
    });
  }

  if (!filePath) return false;

  onProgress?.({
    current: exportPages,
    total: exportPages,
    percent: 85,
    text: t('generator.epubExport.packaging') || '正在打包 EPUB 电子书...'
  });

  onProgress?.({
    current: exportPages,
    total: exportPages,
    percent: 92,
    text: t('generator.epubExport.saving') || '正在写入文件...'
  });

  const epubPayload = { title, chapters, savePath: filePath };
  if (authorizedSourcePath) {
    epubPayload.authorizedSourcePath = authorizedSourcePath;
  }
  const epubData = await invoke('generate_epub', epubPayload);
  if (epubData && epubData.length > 0) {
    await writeFile(filePath, new Uint8Array(epubData));
  }
  return filePath;
}
