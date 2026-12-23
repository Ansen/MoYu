import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeFilenameSegment,
  stripExtension,
  getPathBasename,
  getParentDir,
  joinPath,
  buildBatchMp3Stem,
  allocateUniqueFilename
} from '../src/utils/batchNaming.js';
import { buildMorseExportPlan } from '../src/utils/morseExportPlan.js';
import { hasEncodableMorseToken } from '../src/utils/morseCode.js';
import { parseSelectionRange } from '../src/utils/rangeParser.js';

export function testBatchMp3NamingAndPlan() {
  console.log('--- Running Batch MP3 Naming & Morse Plan Unit Tests ---');

  // 1. Filename sanitization & path utilities
  assert.equal(sanitizeFilenameSegment('Chapter 1: Hello/World*?<>|...'), 'Chapter 1_ Hello_World_____');
  assert.equal(sanitizeFilenameSegment('   '), 'untitled');
  assert.equal(stripExtension('Practice01.TXT'), 'Practice01');
  assert.equal(stripExtension('Book.epub'), 'Book');
  assert.equal(getPathBasename('D:\\Audio\\Practice\\'), 'Practice');
  assert.equal(getPathBasename('/Users/test/book.epub'), 'book.epub');
  assert.equal(getParentDir('D:\\Audio\\book.epub'), 'D:\\Audio');
  assert.equal(getParentDir('/Users/test/book.epub'), '/Users/test');
  assert.equal(joinPath('D:\\Audio\\', 'out.mp3'), 'D:\\Audio\\out.mp3');
  assert.equal(joinPath('/tmp/out', 'test.mp3'), '/tmp/out/test.mp3');

  // 2. Naming rules: single .txt, single .epub, folder with .txt/.epub & recursive subdirs
  assert.equal(
    buildBatchMp3Stem({ inputType: 'file', fileName: 'lesson01.txt' }),
    'lesson01'
  );
  assert.equal(
    buildBatchMp3Stem({ inputType: 'file', fileName: 'CWBook.epub', chapterName: '第 1 章: 起步' }),
    'CWBook-第 1 章_ 起步'
  );
  assert.equal(
    buildBatchMp3Stem({ inputType: 'folder', rootDirName: '基础训练', fileName: '01_digits.txt' }),
    '基础训练-01_digits'
  );
  assert.equal(
    buildBatchMp3Stem({
      inputType: 'folder',
      rootDirName: '书库',
      relativeDirs: ['进阶', '第一卷'],
      fileName: 'Morse.epub',
      chapterName: 'Chapter 3'
    }),
    '书库-进阶-第一卷-Morse-Chapter 3'
  );

  // 3. Collision disambiguation (case-insensitive)
  const used = new Set();
  assert.equal(allocateUniqueFilename('Book-Ch1', 'mp3', used), 'Book-Ch1.mp3');
  assert.equal(allocateUniqueFilename('book-ch1', 'mp3', used), 'book-ch1 (2).mp3');
  assert.equal(allocateUniqueFilename('Book-Ch1', 'mp3', used), 'Book-Ch1 (3).mp3');

  // 4. Morse export plan timing & marker deduplication
  const plan20 = buildMorseExportPlan({
    text: 'CQ DE BA8BAK',
    wpm: 20,
    freq: 600,
    numberMode: 'long',
    enableMarkers: true,
    prefixMarker: '===',
    suffixMarker: 'iii'
  });
  const plan30 = buildMorseExportPlan({
    text: 'CQ DE BA8BAK',
    wpm: 30,
    freq: 600,
    numberMode: 'long',
    enableMarkers: true,
    prefixMarker: '===',
    suffixMarker: 'iii'
  });
  assert.ok(plan20.pulses.length > 0, 'Expected non-empty pulses');
  assert.ok(plan30.totalDurationSec < plan20.totalDurationSec, 'Higher WPM must produce shorter duration');
  assert.equal(plan20.normalizedQueue[0].type, 'prefix');
  assert.equal(plan20.normalizedQueue[plan20.normalizedQueue.length - 1].type, 'suffix');

  // Do not duplicate markers if text already begins/ends with them
  const dedupPlan = buildMorseExportPlan({
    text: '=== 1234 iii',
    wpm: 20,
    enableMarkers: true,
    prefixMarker: '===',
    suffixMarker: 'iii'
  });
  const prefixCount = dedupPlan.normalizedQueue.filter((item) => item.type === 'prefix').length;
  const suffixCount = dedupPlan.normalizedQueue.filter((item) => item.type === 'suffix').length;
  assert.equal(prefixCount, 0, 'Should not duplicate existing prefix marker');
  assert.equal(suffixCount, 0, 'Should not duplicate existing suffix marker');

  // Reject non-Morse text even if markers are enabled
  assert.throws(
    () =>
      buildMorseExportPlan({
        text: '纯中文封面页无电码字符',
        wpm: 20,
        enableMarkers: true,
        prefixMarker: '===',
        suffixMarker: 'iii'
      }),
    /Parsed token queue is empty/
  );

  // 5. Page/chapter & file index range parser
  const allRange = parseSelectionRange('', 10);
  assert.equal(allRange.isAll, true);
  assert.equal(allRange.indices.length, 10);
  assert.equal(allRange.error, null);

  const mixedRange = parseSelectionRange('1, 3-5， 8~9, 4', 10);
  assert.equal(mixedRange.error, null);
  assert.deepEqual(mixedRange.indices, [0, 2, 3, 4, 7, 8]);

  const invalidOrder = parseSelectionRange('10-5', 20);
  assert.ok(invalidOrder.error);

  const outOfBounds = parseSelectionRange('1-45', 40);
  assert.ok(outOfBounds.error);

  const badToken = parseSelectionRange('abc', 10);
  assert.ok(badToken.error);

  // 6. O(1) early-exit Morse token presence check
  assert.equal(hasEncodableMorseToken('CQ DE BA8BAK'), true);
  assert.equal(hasEncodableMorseToken('纯中文封面页无电码字符'), false);
  assert.equal(hasEncodableMorseToken('   \n\t  '), false);
  assert.equal(hasEncodableMorseToken(''), false);
  assert.equal(hasEncodableMorseToken('\u2018'), true); // curly apostrophe maps to '
  assert.equal(hasEncodableMorseToken('中文 123', 'short5'), true);

  console.log('✓ All Batch MP3 naming, range, and export plan tests passed!\n');
}

test('Batch MP3 naming and export plan', testBatchMp3NamingAndPlan);
