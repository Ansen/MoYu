import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import audioPlayer from '../src/utils/audioPlayer.js';
import radioInterference from '../src/utils/radioInterference.js';

export function testRadioInterferenceLogic() {
  console.log('--- Running Radio Interference Engine Unit Tests ---');

  // 1. 初始状态校验
  assert.equal(radioInterference.level, 0);
  assert.equal(radioInterference.isPlaying, false);
  assert.equal(radioInterference.centerFreq, 600);
  assert.deepEqual(radioInterference.modes, { noise: true, qsb: true, qrh: true, qrm: true });
  console.log('✓ Initial radio interference state and modes validated.');

  // 2. 强度边界钳位
  radioInterference.setLevel(35);
  assert.equal(radioInterference.level, 35);
  radioInterference.setLevel(-10);
  assert.equal(radioInterference.level, 0);
  radioInterference.setLevel(150);
  assert.equal(radioInterference.level, 100);
  radioInterference.setLevel(0);
  assert.equal(radioInterference.level, 0);
  console.log('✓ Level clamping and reset validated.');

  // 3. 频率范围同步与钳位
  radioInterference.setFrequency(700);
  assert.equal(radioInterference.centerFreq, 700);
  radioInterference.setFrequency(50);
  assert.equal(radioInterference.centerFreq, 100);
  radioInterference.setFrequency(3000);
  assert.equal(radioInterference.centerFreq, 2000);
  console.log('✓ Frequency sync and limits validated.');

  // 4. 播放状态与四种干扰模式开关
  radioInterference.syncPlaybackState(true);
  assert.equal(radioInterference.isPlaying, true);
  radioInterference.syncPlaybackState(false);
  assert.equal(radioInterference.isPlaying, false);

  radioInterference.setModes({ qsb: false, qrh: false });
  assert.deepEqual(radioInterference.modes, { noise: true, qsb: false, qrh: false, qrm: true });
  radioInterference.setModes({ qsb: true, qrh: true });
  assert.deepEqual(radioInterference.modes, { noise: true, qsb: true, qrh: true, qrm: true });
  console.log('✓ Playback sync and sub-mode toggles validated.');

  // 5. QRM 正文切片、切换更新、session 回退与异常短文本回退（仅验证返回结果，不耦合私有缓存字段）
  const FALLBACK_WORDS = new Set(['CQ', 'TEST', '5NN', '73', 'QRZ', 'DE', 'UR', 'RST', 'TU', 'BK']);
  const sampleText = 'PARIS 12345 CQ DE BG4QGX';
  const expectedSample = 'PARIS12345CQDEBG4QGX';
  radioInterference.setCurrentText(sampleText);

  const snippet1 = radioInterference._getQrmTextSnippet();
  assert.ok(snippet1.length >= 2 && snippet1.length <= 4);
  assert.ok(/^[A-Z0-9]+$/.test(snippet1));
  assert.ok(expectedSample.includes(snippet1));

  // 更新正文后切片必须来源于新正文
  const nextText = 'hello-world 98765!';
  const expectedNext = 'HELLOWORLD98765';
  radioInterference.setCurrentText(nextText);
  const snippet2 = radioInterference._getQrmTextSnippet();
  assert.ok(expectedNext.includes(snippet2));

  // 正文为空时回退到 audioPlayer.session.text；均为空或过短时回退到高频通联缩语
  const originalSession = audioPlayer.session;
  try {
    radioInterference.setCurrentText('');
    audioPlayer.session = { text: 'abc-123' };
    const sessionSnippet1 = radioInterference._getQrmTextSnippet();
    assert.ok('ABC123'.includes(sessionSnippet1));

    audioPlayer.session = { text: 'xyz-789' };
    const sessionSnippet2 = radioInterference._getQrmTextSnippet();
    assert.ok('XYZ789'.includes(sessionSnippet2));

    audioPlayer.session = null;
    for (const shortText of ['', '   ', '!!!---...', '  a  ', '!7!']) {
      radioInterference.setCurrentText(shortText);
      const fallbackSnippet = radioInterference._getQrmTextSnippet();
      assert.ok(FALLBACK_WORDS.has(fallbackSnippet), `Unexpected fallback '${fallbackSnippet}' for '${shortText}'`);
    }
  } finally {
    audioPlayer.session = originalSession;
  }

  // destroy() 不应抛错且能安全重置
  radioInterference.setCurrentText('DESTROY CACHE TEST 1234');
  radioInterference._getQrmTextSnippet();
  radioInterference.destroy();

  // 性能回归：200KB 文档 100 次采样应远低于历史基线 2,299.96ms
  const chunk = 'PARIS 12345 CQ DE BG4QGX - The quick brown fox jumps over the lazy dog. 73 TU! \n';
  const doc200KB = chunk.repeat(Math.ceil((200 * 1024) / chunk.length)).slice(0, 200 * 1024);
  radioInterference.setCurrentText(doc200KB);
  const perfStart = performance.now();
  for (let i = 0; i < 100; i++) {
    const s = radioInterference._getQrmTextSnippet();
    assert.ok(s.length >= 2 && s.length <= 4);
  }
  const perfElapsedMs = performance.now() - perfStart;
  assert.ok(perfElapsedMs < 200, `100 QRM bursts on 200 KB doc took ${perfElapsedMs.toFixed(2)} ms (expected < 200 ms)`);
  console.log(`✓ QRM snippet extraction, fallback, destroy & perf validated (100x200KB: ${perfElapsedMs.toFixed(2)} ms).`);

  // 复位全局单例状态
  radioInterference.setCurrentText('');
  radioInterference.setLevel(0);
  radioInterference.syncPlaybackState(false);
  console.log('✓ Radio Interference Engine tests completed successfully.\n');
}

test('Radio interference engine', testRadioInterferenceLogic);
