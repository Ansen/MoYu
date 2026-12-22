import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MORSE_AUDIO_CONFIG, clampFontSize, clampWpm, clampFreq } from '../src/config/morseAudio.js';
import { parseTelegramContent } from '../src/utils/telegramParser.js';

export function testReaderToolbarLogic() {
  console.log('--- Running Reader Toolbar Boundary & Parser Logic Tests ---');

  // 1. 字号钳位与非法输入回退（复用真实 MORSE_AUDIO_CONFIG / clampFontSize）
  assert.equal(clampFontSize(8), MORSE_AUDIO_CONFIG.FONT_SIZE.MIN);
  assert.equal(clampFontSize(150), MORSE_AUDIO_CONFIG.FONT_SIZE.MAX);
  assert.equal(clampFontSize(24), 24);
  assert.equal(clampFontSize('invalid'), MORSE_AUDIO_CONFIG.FONT_SIZE.DEFAULT);

  // 2. WPM 速度钳位与非法输入回退
  assert.equal(clampWpm(2), MORSE_AUDIO_CONFIG.WPM.MIN);
  assert.equal(clampWpm(80), MORSE_AUDIO_CONFIG.WPM.MAX);
  assert.equal(clampWpm(20), 20);
  assert.equal(clampWpm(Number.NaN), MORSE_AUDIO_CONFIG.WPM.DEFAULT);

  // 3. 频率钳位与非法输入回退
  assert.equal(clampFreq(50), MORSE_AUDIO_CONFIG.FREQUENCY.MIN);
  assert.equal(clampFreq(2000), MORSE_AUDIO_CONFIG.FREQUENCY.MAX);
  assert.equal(clampFreq(380), 380);
  assert.equal(clampFreq('abc'), MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT);
  console.log('✓ Real MORSE_AUDIO_CONFIG clamp helpers and fallbacks validated.');

  // 4. 网格排版资格校验（词组长度 <= 5）
  const resStandard = parseTelegramContent('3424 0856 4872 2037 9720');
  const resProse = parseTelegramContent('Internationalization accessibility documentation 1234567');
  const resMixed = parseTelegramContent('3424 0856 123456 4872');

  assert.equal(resStandard.isGridEligible, true, 'Standard 4-5 digit groups must be grid eligible');
  assert.equal(resProse.isGridEligible, false, 'Long words (>5 chars) must NOT be grid eligible');
  assert.equal(resMixed.isGridEligible, false, 'Mixed text with >5 char group must NOT be grid eligible');
  console.log('✓ Grid layout restriction (group length <= 5) validated.');

  // 5. 确保 10 字母常规英语单词绝不被误切分为 5 字母碎片
  const naturalEnglishSentence = 'maintaining stability In response to separatist activities resolutely separatism commitment initiative Confronted especially';
  const resNatural = parseTelegramContent(naturalEnglishSentence);
  for (const word of ['separatist', 'activities', 'resolutely', 'commitment']) {
    assert.ok(resNatural.cleanText.includes(word), `${word} must remain intact`);
  }
  console.log('✓ Natural English 10-character words integrity validated.');

  console.log('All Reader Toolbar logic tests passed successfully!\n');
}

test('Reader toolbar boundaries and parser', testReaderToolbarLogic);
