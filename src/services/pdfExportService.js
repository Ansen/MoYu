import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { generateTelegramPages } from '../utils/morse/structuredRandom';
import { generateTelegramPdf } from '../utils/pdfHelper';
import { sanitizeFilename } from '../utils/runtime';

/** 生成并导出多页 A4 横版电报抄收练习 PDF */
export async function exportPdfPractice({
  exportPages,
  presetMode,
  effectiveLength,
  effectiveMaxDigits,
  effectiveGroupCount,
  includeCallsignSuffix,
  pool,
  noAdjacentDup,
  digitSlots = null,
  title,
  t,
  onProgress,
  generatedPages: pregeneratedPages,
  targetFilePath = null
}) {
  const generatedPages = Array.isArray(pregeneratedPages) && pregeneratedPages.length > 0
    ? [...pregeneratedPages]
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
          text: (t('generator.pdfExport.generating') || '正在生成第 {current} / {total} 页 PDF...')
            .replace('{current}', current)
            .replace('{total}', total)
        });
      }
    });

  let filePath = targetFilePath;
  if (!filePath) {
    filePath = await save({
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      defaultPath: `${sanitizeFilename(title)}.pdf`
    });
  }

  if (!filePath) return false;

  onProgress?.({
    current: exportPages,
    total: exportPages,
    percent: 88,
    text: t('generator.pdfExport.saving') || '正在生成 PDF 矢量排版...'
  });

  const pdfBytes = await generateTelegramPdf({
    pages: generatedPages,
    title,
    presetMode,
    groupLength: effectiveLength,
    groupCount: effectiveGroupCount,
    includePageNumber: true
  });

  onProgress?.({
    current: exportPages,
    total: exportPages,
    percent: 95,
    text: t('generator.pdfExport.saving') || '正在写入 PDF 文件...'
  });

  await writeFile(filePath, pdfBytes);
  return filePath;
}
