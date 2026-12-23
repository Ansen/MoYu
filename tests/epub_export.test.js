import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatEpubChapterHtml,
  buildTocLookupIndex,
  resolveChapterLabel
} from '../src/utils/epubHelper.js';

export function testEpubExportFormatting() {
  console.log('--- Running EPUB Export Responsive Formatting Unit Tests ---');

  // 1. Test standard groups formatting with start/end markers
  const sampleGroups = Array.from({ length: 100 }, (_, i) => String(1000 + i).split(''));
  const chapterHtml = formatEpubChapterHtml({
    groups: sampleGroups,
    startMarker: '===',
    endMarker: 'iii +'
  });

  if (!chapterHtml.startsWith('<p') || !chapterHtml.includes('telegram-content')) {
    throw new Error('Expected clean paragraph structure with telegram-content class');
  }
  if (!chapterHtml.includes('===') || !chapterHtml.includes('iii +')) {
    throw new Error('Expected configured start & end markers to be included in EPUB text');
  }
  if (chapterHtml.includes('<table') || chapterHtml.includes('277mm')) {
    throw new Error('Obsolete print table styles should be completely removed from EPUB');
  }
  console.log('✓ Standard groups correctly formatted as clean, reflowable EPUB paragraph with start/end markers.');

  // 2. Test empty markers
  const cleanHtml = formatEpubChapterHtml({
    groups: ['AAAA', 'BBBB', 'CCCC'],
    startMarker: '',
    endMarker: ''
  });
  if (cleanHtml.includes('===') || cleanHtml.includes('iii')) {
    throw new Error('Empty markers should not inject default text');
  }
  if (!cleanHtml.includes('AAAA BBBB CCCC')) {
    throw new Error('Tokens should be joined cleanly with single space');
  }
  // 3. Test default arguments (no markers provided)
  const defaultHtml = formatEpubChapterHtml({
    groups: ['1234', '5678']
  });
  if (defaultHtml.includes('===') || defaultHtml.includes('iii')) {
    throw new Error('Default formatting should not contain any markers');
  }
  if (!defaultHtml.includes('1234 5678')) {
    throw new Error('Default formatting should contain clean tokens');
  }
  console.log('✓ Default formatting without markers verified.');

  // 4. O(1) EPUB TOC lookup equivalence & 2000-chapter performance check
  const sampleToc = [
    { id: '1', label: 'Exact Match', href: 'Text/ch1.xhtml#top' },
    { id: '2', label: 'Suffix Match', href: 'ch2.xhtml' },
    { id: '3', label: 'Longer TOC Path', href: 'OEBPS/Text/ch3.xhtml' },
    { id: '4', label: 'First Basename', href: 'part1/common.xhtml' },
    { id: '5', label: 'Second Basename', href: 'part2/common.xhtml' }
  ];
  const tocIndex = buildTocLookupIndex(sampleToc);
  assert.equal(resolveChapterLabel('./Text/ch1.xhtml', tocIndex, 0), 'Exact Match');
  assert.equal(resolveChapterLabel('OEBPS/Text/ch2.xhtml', tocIndex, 1), 'Suffix Match');
  assert.equal(resolveChapterLabel('Text/ch3.xhtml', tocIndex, 2), 'Longer TOC Path');
  assert.equal(resolveChapterLabel('other/common.xhtml', tocIndex, 3), 'First Basename');
  assert.equal(resolveChapterLabel('missing.xhtml', tocIndex, 4), '第 5 章');

  const bigToc = Array.from({ length: 2000 }, (_, i) => ({
    id: `ch-${i}`,
    label: `Chapter ${i + 1}`,
    href: `OEBPS/Text/chapter_${i + 1}.xhtml`
  }));
  const t0 = performance.now();
  const bigIndex = buildTocLookupIndex(bigToc);
  for (let i = 0; i < 2000; i++) {
    assert.equal(resolveChapterLabel(`Text/chapter_${i + 1}.xhtml`, bigIndex, i), `Chapter ${i + 1}`);
  }
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 100, `Expected 2000 TOC lookups < 100ms, got ${elapsed.toFixed(1)}ms`);

  console.log('All EPUB Export Formatting tests passed successfully!\n');
}

test('EPUB export formatting', testEpubExportFormatting);
