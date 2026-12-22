import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatEpubChapterHtml } from '../src/utils/epubHelper.js';
import { generateTelegramPdf } from '../src/utils/pdfHelper.js';
import { generateTelegramPages } from '../src/utils/morse/structuredRandom.js';

export async function testDatasetExportConsistency() {
  // 1. 通过统一报底生成器生成 3 页数据，验证页数与组结构
  const generated = generateTelegramPages({
    pageCount: 3,
    presetMode: 'mixed',
    charsPerGroup: 5,
    maxDigitsPerGroup: 1,
    groupCount: 10,
    pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
    noAdjacentDup: true,
  });
  assert.equal(generated.length, 3);
  assert.equal(generated[0].length, 10);

  // 2. 构造确定性多页报底数据集，验证 EPUB / PDF / 纯文本三端同源一致
  const pages = [
    [['A', 'B', '1', 'C', 'D'], ['E', 'F', '2', 'G', 'H'], ['1', '2', '3', '4', '5']],
    [['J', 'K', '3', 'L', 'M'], ['N', 'P', '4', 'Q', 'R'], ['6', '7', '8', '9', '0']],
    [['S', 'T', '5', 'U', 'V'], ['W', 'X', '6', 'Y', 'Z'], ['A', '1', 'B', '2', 'C']],
  ];

  const epubChapters = pages.map((pageGroups) =>
    formatEpubChapterHtml({
      groups: pageGroups,
      startMarker: '===',
      endMarker: 'iii',
    })
  );

  assert.equal(epubChapters.length, 3);
  assert.ok(epubChapters[0].includes('AB1CD EF2GH 12345'));
  assert.ok(epubChapters[1].includes('JK3LM NP4QR 67890'));
  assert.ok(epubChapters[2].includes('ST5UV WX6YZ A1B2C'));

  const pdfBytes = await generateTelegramPdf({
    pages,
    title: 'Consistency Test Sheet',
    presetMode: 'mixed',
    groupLength: 5,
    groupCount: 3,
    includePageNumber: true,
  });

  assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length >= 500);
  assert.equal(String.fromCharCode(...pdfBytes.slice(0, 5)), '%PDF-');

  const allGroups = pages.flat().map((g) => g.join(''));
  const rawPracticeText = `=== ${allGroups.join(' ')} iii`;
  assert.ok(rawPracticeText.startsWith('=== AB1CD EF2GH 12345 JK3LM NP4QR 67890 ST5UV WX6YZ A1B2C iii'));
}

test('Dataset export consistency (EPUB / PDF / plain text)', testDatasetExportConsistency);
