import { test } from 'node:test';
import assert from 'node:assert/strict';
import audioPlayer, { AUDIO_STATE } from '../src/utils/audioPlayer.js';
import { NUMBER_MODES } from '../src/utils/morseCode.js';

export async function testAudioPlayerLogic() {
  console.log('--- Running Audio Player Public Behavior Tests ---');

  // 1. 初始状态与状态枚举清理验证（移除 WARMING 与死接口）
  assert.equal('WARMING' in AUDIO_STATE, false, 'AUDIO_STATE.WARMING should be removed');
  assert.equal(audioPlayer.playMorseText, undefined, 'playMorseText alias should be removed');
  assert.equal(audioPlayer.warmUp, undefined, 'audioPlayer.warmUp alias should be removed');
  assert.equal(audioPlayer.destroy, undefined, 'unused destroy() should be removed');
  assert.equal(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(audioPlayer), 'currentTime'), undefined, 'currentTime getter should be removed');

  const initSnap = audioPlayer.getSnapshot();
  assert.equal(initSnap.state, AUDIO_STATE.IDLE);
  assert.equal(initSnap.isPlaying, false);
  assert.equal(initSnap.isPaused, false);
  assert.equal(audioPlayer.state, audioPlayer.playbackState.state, 'state and playbackState.state must stay merged');
  console.log('✓ Initial state, merged state accessor, and removed dead APIs validated.');

  // 2. 音量控制
  audioPlayer.setOutputVolume(80);
  assert.equal(audioPlayer.getSnapshot().volume, 80);
  audioPlayer.setOutputVolume(100);
  console.log('✓ setOutputVolume validated.');

  // 3. 播放 / 暂停 / 恢复 / 停止公开状态机流转
  const startRes = await audioPlayer.toggle('CQ CQ TEST');
  assert.equal(startRes.action, 'started');
  assert.equal(audioPlayer.getSnapshot().state, AUDIO_STATE.PLAYING);
  assert.equal(audioPlayer.getSnapshot().isPlaying, true);
  assert.equal(audioPlayer.getSnapshot().isPaused, false);

  audioPlayer.pause();
  assert.equal(audioPlayer.getSnapshot().state, AUDIO_STATE.PAUSED);
  assert.equal(audioPlayer.getSnapshot().isPaused, true);

  await audioPlayer.resume();
  assert.equal(audioPlayer.getSnapshot().state, AUDIO_STATE.PLAYING);
  assert.equal(audioPlayer.getSnapshot().isPaused, false);

  const pauseRes = await audioPlayer.toggle();
  assert.equal(pauseRes.action, 'paused');
  const resumeRes = await audioPlayer.toggle();
  assert.equal(resumeRes.action, 'resumed');

  audioPlayer.stop();
  assert.equal(audioPlayer.getSnapshot().state, AUDIO_STATE.STOPPED);
  assert.equal(audioPlayer.getSnapshot().isPlaying, false);
  assert.equal(audioPlayer.getSnapshot().isPaused, false);
  console.log('✓ Play / pause / resume / toggle / stop transitions validated.');

  // 4. 配置更新与订阅通知（含订阅者抛错隔离）
  const snapshots = [];
  const unsubscribe = audioPlayer.subscribe((snap) => snapshots.push(snap));
  audioPlayer.updateConfig({ wpm: 25, freq: 650, numberMode: 'short5', useHarmonics: true });
  const latestCfg = audioPlayer.getSnapshot().config;
  assert.deepEqual(latestCfg, { wpm: 25, freq: 650, numberMode: 'short5', useHarmonics: true });
  assert.ok(snapshots.length >= 2);
  unsubscribe();

  const originalConsoleError = console.error;
  let loggedErrorArgs = null;
  console.error = (...args) => { loggedErrorArgs = args; };
  let throwingUnsub = null;
  try {
    throwingUnsub = audioPlayer.subscribe(() => {
      throw new Error('Intentional subscriber init failure');
    });
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(typeof throwingUnsub, 'function');
  assert.ok(Array.isArray(loggedErrorArgs) && loggedErrorArgs[1] instanceof Error);
  throwingUnsub();
  console.log('✓ updateConfig, subscribe notifications, and error boundary validated.');

  // 5. Session 复用与 seek 定位
  await audioPlayer.play('CQ CQ TEST', { wpm: 20 });
  audioPlayer.stop();
  await audioPlayer.seek(4);
  assert.equal(audioPlayer.getSnapshot().session.startIndex, 4);
  assert.equal(audioPlayer.getSnapshot().session.text, 'CQ CQ TEST');
  const fallbackToggle = await audioPlayer.toggle('');
  assert.equal(fallbackToggle.action, 'started');
  audioPlayer.stop();
  console.log('✓ Session context fallback and seek validated.');

  // 6. 播放中热切换 WPM 与数码模式（仅验证公开状态与 timelineVersion 递增）
  await audioPlayer.play('0123456789', { wpm: 20, numberMode: 'long' });
  const versionAfterPlay = audioPlayer.getSnapshot().timelineVersion;

  audioPlayer.setOutputVolume(65);
  assert.equal(audioPlayer.getSnapshot().timelineVersion, versionAfterPlay, 'Volume change must not rebuild timeline');

  audioPlayer.updateConfig({ numberMode: 'short5' });
  assert.equal(audioPlayer.getSnapshot().config.numberMode, 'short5');
  assert.ok(audioPlayer.getSnapshot().timelineVersion > versionAfterPlay);

  const versionAfterMode = audioPlayer.getSnapshot().timelineVersion;
  audioPlayer.updateConfig({ wpm: 35, numberMode: 'short10' });
  assert.equal(audioPlayer.getSnapshot().config.wpm, 35);
  assert.equal(audioPlayer.getSnapshot().config.numberMode, 'short10');
  assert.ok(audioPlayer.getSnapshot().timelineVersion > versionAfterMode);
  audioPlayer.stop();
  console.log('✓ Runtime WPM/numberMode hot-reload & timelineVersion monotonicity validated.');

  // 7. 外部干扰调制接口 applyExternalModulation / resetExternalModulation 验证
  const calls = [];
  const savedCtx = audioPlayer.audioContext;
  const savedGain = audioPlayer.masterGain;
  const savedOsc = audioPlayer.osc;
  try {
    audioPlayer.audioContext = {
      currentTime: 2.5,
      createPeriodicWave: () => ({}),
    };
    audioPlayer.masterGain = {
      gain: {
        setTargetAtTime: (val, time, tc) => calls.push({ node: 'gain', val, time, tc }),
        cancelScheduledValues: (time) => calls.push({ node: 'gainCancel', time }),
      },
    };
    audioPlayer.osc = {
      setPeriodicWave: () => {},
      frequency: {
        setValueAtTime: () => {},
        setTargetAtTime: (val, time, tc) => calls.push({ node: 'freq', val, time, tc }),
        cancelScheduledValues: (time) => calls.push({ node: 'freqCancel', time }),
      },
    };
    audioPlayer.setOutputVolume(100);
    audioPlayer.updateConfig({ freq: 500, useHarmonics: false });
    audioPlayer.applyExternalModulation({ gainMultiplier: 0.5, freqHz: 620, timeConstant: 0.035 });
    audioPlayer.resetExternalModulation(400, 0.03);
    assert.ok(calls.some((c) => c.node === 'gain' && Math.abs(c.val - 0.5) < 1e-6));
    assert.ok(calls.some((c) => c.node === 'freq' && c.val === 620));
    assert.ok(calls.some((c) => c.node === 'gainCancel' && c.time === 2.5));
    assert.ok(calls.some((c) => c.node === 'freqCancel' && c.time === 2.5));
    assert.ok(calls.some((c) => c.node === 'freq' && c.val === 500));
  } finally {
    audioPlayer.audioContext = savedCtx;
    audioPlayer.masterGain = savedGain;
    audioPlayer.osc = savedOsc;
    audioPlayer.stop();
  }
  console.log('✓ External modulation interface (gain/freq apply & reset) validated.');

  // 8. 报头/报尾 markerChars 原始大小写保留与进度读取
  await audioPlayer.play('1234', {
    enableMarkers: true,
    prefixMarker: 'ka  Bt',
    suffixMarker: 'iii   +',
  });
  const savedProgressCtx = audioPlayer.audioContext;
  try {
    const prefixItem = audioPlayer.queue.find((item) => item.type === 'prefix' && item.markerIndex === 1);
    assert.ok(prefixItem);
    assert.deepEqual(prefixItem.markerChars, ['k', 'a', ' ', 'B', 't']);
    assert.equal(audioPlayer.queue.find((item) => item.type === 'prefix').code, '-.-');

    const suffixItems = audioPlayer.queue.filter((item) => item.type === 'suffix');
    assert.deepEqual(suffixItems[0].markerChars, ['i', 'i', 'i', ' ', '+']);

    const prefixItems = audioPlayer.queue.filter((item) => item.type === 'prefix');
    prefixItems[0].startTime = 0;
    prefixItems[0].endTime = 1;
    prefixItem.startTime = 1;
    prefixItem.endTime = 2;
    audioPlayer.queueIndex = audioPlayer.queue.length;
    audioPlayer.audioContext = { currentTime: 1.5 };
    const progress = audioPlayer.getPlaybackProgress();
    assert.deepEqual(progress.activeMarker, {
      type: 'prefix',
      text: 'ka  Bt',
      chars: ['k', 'a', ' ', 'B', 't'],
      charIndex: 1,
    });
  } finally {
    audioPlayer.audioContext = savedProgressCtx;
    audioPlayer.stop();
  }
  console.log('✓ Prefix/Suffix markerChars case preservation & getPlaybackProgress validated.');

  // 9. 数码表完整性校验（long / short5 / short10）
  const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
  for (const d of digits) {
    assert.equal(NUMBER_MODES.long[d].length, 5);
  }
  assert.deepEqual(digits.filter((d) => NUMBER_MODES.short5[d] !== NUMBER_MODES.long[d]).sort(), ['0', '1', '2', '8', '9']);
  assert.equal(NUMBER_MODES.short5['7'], '--...');
  assert.equal(digits.filter((d) => NUMBER_MODES.short10[d] !== NUMBER_MODES.long[d]).length, 10);
  assert.equal(new Set(digits.map((d) => NUMBER_MODES.short10[d])).size, 10);
  console.log('✓ NUMBER_MODES integrity validated.');

  console.log('All Audio Player tests passed successfully!\n');
}

test('Audio player public behavior', testAudioPlayerLogic);
