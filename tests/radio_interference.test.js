import assert from 'assert';
import { performance } from 'node:perf_hooks';
import audioPlayer from '../src/utils/audioPlayer.js';
import radioInterference from '../src/utils/radioInterference.js';

export function testRadioInterferenceLogic() {
  console.log('--- Running Radio Interference Engine Unit Tests ---');

  // 1. Initial State Check
  assert.strictEqual(radioInterference.level, 0, 'Default interference level must be 0 (no interference)');
  assert.strictEqual(radioInterference.isPlaying, false, 'Default isPlaying must be false');
  assert.strictEqual(radioInterference.centerFreq, 600, 'Default center frequency should be 600Hz');
  assert.deepStrictEqual(radioInterference.modes, {
    noise: true,
    qsb: true,
    qrh: true,
    qrm: true
  }, 'Default modes should have noise, qsb, qrh, qrm all enabled');
  console.log('✓ Initial radio interference state and modes validated.');

  // 2. Level Setting & Boundary Clamping Check
  radioInterference.setLevel(35);
  assert.strictEqual(radioInterference.level, 35, 'Level should be set to 35');

  radioInterference.setLevel(-10);
  assert.strictEqual(radioInterference.level, 0, 'Negative levels should clamp to 0');

  radioInterference.setLevel(150);
  assert.strictEqual(radioInterference.level, 100, 'Levels > 100 should clamp to 100');

  radioInterference.setLevel(0);
  assert.strictEqual(radioInterference.level, 0, 'Level can be reset to 0');
  console.log('✓ Level clamping and reset validated.');

  // 3. Frequency Sync Check
  radioInterference.setFrequency(700);
  assert.strictEqual(radioInterference.centerFreq, 700, 'Frequency should update to 700Hz');

  radioInterference.setFrequency(50);
  assert.strictEqual(radioInterference.centerFreq, 100, 'Frequency < 100 should clamp to 100Hz');

  radioInterference.setFrequency(3000);
  assert.strictEqual(radioInterference.centerFreq, 2000, 'Frequency > 2000 should clamp to 2000Hz');
  console.log('✓ Frequency sync and limits validated.');

  // 4. Playback State Synchronization Check
  radioInterference.syncPlaybackState(true);
  assert.strictEqual(radioInterference.isPlaying, true, 'isPlaying should be true');

  radioInterference.syncPlaybackState(false);
  assert.strictEqual(radioInterference.isPlaying, false, 'isPlaying should be false');
  console.log('✓ Playback state sync validated.');

  // 5. Four Sub-modes (底噪, QSB, QRH, QRM) Toggle Check
  radioInterference.setModes({ qsb: false, qrh: false });
  assert.strictEqual(radioInterference.modes.qsb, false, 'QSB should be disabled');
  assert.strictEqual(radioInterference.modes.qrh, false, 'QRH should be disabled');
  assert.strictEqual(radioInterference.modes.noise, true, 'Noise should remain enabled');
  assert.strictEqual(radioInterference.modes.qrm, true, 'QRM should remain enabled');

  radioInterference.setModes({ qsb: true, qrh: true });
  assert.strictEqual(radioInterference.modes.qsb, true, 'QSB should be restored');
  assert.strictEqual(radioInterference.modes.qrh, true, 'QRH should be restored');
  console.log('✓ Radio Interference sub-modes (noise, qsb, qrh, qrm) validated.');

  // 6. QRM Context Text Snippet Extraction, Caching & Fallback Check
  const FALLBACK_WORDS = new Set(['CQ', 'TEST', '5NN', '73', 'QRZ', 'DE', 'UR', 'RST', 'TU', 'BK']);
  const sampleText = 'PARIS 12345 CQ DE BG4QGX';
  radioInterference.setCurrentText(sampleText);
  // Cache is populated lazily (empty until first _getQrmTextSnippet call)
  assert.strictEqual(radioInterference._qrmCacheSource, '', 'Cache should be populated lazily after setCurrentText');
  assert.strictEqual(radioInterference._qrmValidText, '', 'Filtered cache should be empty before first snippet call');

  const snippet1 = radioInterference._getQrmTextSnippet();
  assert.ok(snippet1 && snippet1.length >= 2 && snippet1.length <= 4, 'Snippet should be between 2 and 4 characters');
  assert.ok(/^[A-Z0-9]+$/.test(snippet1), 'Snippet characters must be valid alphanumeric');
  assert.strictEqual(radioInterference._qrmCacheSource, sampleText, 'Cache source should match currentText after first call');
  assert.strictEqual(radioInterference._qrmValidText, 'PARIS12345CQDEBG4QGX', 'Filtered cache should contain uppercase alphanumeric chars');
  assert.ok(radioInterference._qrmValidText.includes(snippet1), 'Snippet should be a contiguous slice of filtered text');

  // Repeated calls and redundant setCurrentText with identical text should reuse cache
  const cachedValidText = radioInterference._qrmValidText;
  radioInterference.setCurrentText(sampleText);
  assert.strictEqual(radioInterference._qrmCacheSource, sampleText, 'Identical setCurrentText should keep cache intact');
  const snippet2 = radioInterference._getQrmTextSnippet();
  assert.strictEqual(radioInterference._qrmValidText, cachedValidText, 'Repeated calls should reuse cached filtered text');
  assert.ok(cachedValidText.includes(snippet2), 'Repeated snippet should come from cached filtered text');

  // Changing currentText should invalidate cache lazily and rebuild on next snippet call
  const nextText = 'hello-world 98765!';
  radioInterference.setCurrentText(nextText);
  assert.strictEqual(radioInterference._qrmCacheSource, '', 'setCurrentText with new text should clear cached source');
  assert.strictEqual(radioInterference._qrmValidText, '', 'setCurrentText with new text should clear cached valid text');
  const snippet3 = radioInterference._getQrmTextSnippet();
  assert.strictEqual(radioInterference._qrmCacheSource, nextText, 'Cache should rebuild for updated currentText');
  assert.strictEqual(radioInterference._qrmValidText, 'HELLOWORLD98765', 'Filtered cache should uppercase and strip non-alphanumeric chars');
  assert.ok(radioInterference._qrmValidText.includes(snippet3), 'Snippet should come from updated filtered text');

  // Test audioPlayer.session.text fallback and cache updates when currentText is empty
  const originalSession = audioPlayer.session;
  try {
    radioInterference.setCurrentText('');
    audioPlayer.session = { text: 'abc-123' };
    const sessionSnippet1 = radioInterference._getQrmTextSnippet();
    assert.strictEqual(radioInterference._qrmCacheSource, 'abc-123', 'Cache should key on audioPlayer.session.text when currentText is empty');
    assert.strictEqual(radioInterference._qrmValidText, 'ABC123', 'Filtered cache should reflect session text');
    assert.ok('ABC123'.includes(sessionSnippet1), 'Snippet should come from audioPlayer.session.text');

    audioPlayer.session = { text: 'xyz-789' };
    const sessionSnippet2 = radioInterference._getQrmTextSnippet();
    assert.strictEqual(radioInterference._qrmCacheSource, 'xyz-789', 'Cache should refresh when audioPlayer.session.text changes');
    assert.strictEqual(radioInterference._qrmValidText, 'XYZ789', 'Filtered cache should reflect updated session text');
    assert.ok('XYZ789'.includes(sessionSnippet2), 'Snippet should come from updated audioPlayer.session.text');

    // Test empty and <2 alphanumeric character text fallback to classic callsigns/abbreviations
    audioPlayer.session = null;
    for (const shortText of ['', '   ', '!!!---...', '  a  ', '!7!']) {
      radioInterference.setCurrentText(shortText);
      const fallbackSnippet = radioInterference._getQrmTextSnippet();
      assert.ok(FALLBACK_WORDS.has(fallbackSnippet), `Fallback snippet '${fallbackSnippet}' for '${shortText}' should be a known fallback word`);
    }
  } finally {
    audioPlayer.session = originalSession;
  }

  // Test destroy clears cached strings
  radioInterference.setCurrentText('DESTROY CACHE TEST 1234');
  radioInterference._getQrmTextSnippet();
  assert.ok(radioInterference._qrmValidText.length > 0, 'Cache should be populated before destroy');
  radioInterference.destroy();
  assert.strictEqual(radioInterference._qrmCacheSource, '', 'destroy() should clear _qrmCacheSource');
  assert.strictEqual(radioInterference._qrmValidText, '', 'destroy() should clear _qrmValidText');

  // Performance regression test: 100 calls on a 200 KB document must stay well below the 2,299.96 ms baseline
  const chunk = 'PARIS 12345 CQ DE BG4QGX - The quick brown fox jumps over the lazy dog. 73 TU! \n';
  const doc200KB = chunk.repeat(Math.ceil((200 * 1024) / chunk.length)).slice(0, 200 * 1024);
  radioInterference.setCurrentText(doc200KB);
  const perfStart = performance.now();
  for (let i = 0; i < 100; i++) {
    const s = radioInterference._getQrmTextSnippet();
    assert.ok(s.length >= 2 && s.length <= 4, 'Benchmark snippet should remain 2 to 4 characters');
  }
  const perfElapsedMs = performance.now() - perfStart;
  assert.ok(
    perfElapsedMs < 200,
    `100 QRM bursts on 200 KB document took ${perfElapsedMs.toFixed(2)} ms (expected < 200 ms, baseline was 2299.96 ms)`
  );
  console.log(`✓ QRM text snippet caching, fallback, and perf validated (Sample: '${snippet1}', 100x200KB: ${perfElapsedMs.toFixed(2)} ms)`);

  // Reset to clean state
  radioInterference.setCurrentText('');
  radioInterference.setLevel(0);
  radioInterference.syncPlaybackState(false);
  console.log('✓ Radio Interference Engine tests completed successfully.');
}
