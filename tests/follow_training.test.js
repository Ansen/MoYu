import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateUnitDuration,
  generateTargetTimeline,
  extractUserPulsesAndGaps,
  analyzeSession,
} from '../src/utils/morseTimingAnalyzer.js';
import { textToMorseTokens, getCharMorseCode, normalizeMorseTokenGaps } from '../src/utils/morseCode.js';

export function testFollowTrainingLogic() {
  console.log('--- Running CW Follow Training Behavioral Unit Tests ---');

  // 1. WPM 时间基准计算与上下限钳位
  assert.equal(calculateUnitDuration(20), 60, '20 WPM should yield 60ms unit');
  assert.equal(calculateUnitDuration(12), 100, '12 WPM should yield 100ms unit');
  assert.equal(calculateUnitDuration(2), 240, 'Minimum WPM clamp at 5 => 240ms');
  assert.equal(calculateUnitDuration(99), 20, 'Maximum WPM clamp at 60 => 20ms');
  console.log('✓ Unit duration calculation & clamping validated.');

  // 2. morseCode.js 编码与空格归一化行为验证
  assert.equal(getCharMorseCode('A', 'long'), '.-');
  assert.equal(getCharMorseCode('0', 'long'), '-----');
  assert.equal(getCharMorseCode('0', 'short5'), '-');
  assert.equal(getCharMorseCode('4', 'short10'), '...-');

  const rawTokens = textToMorseTokens('AB   \t\n CD', 'long');
  assert.equal(rawTokens.filter((tok) => tok.code === null).length, 1, 'Consecutive whitespace must collapse to one gap');
  const normalized = normalizeMorseTokenGaps([
    { char: ' ', code: null },
    { char: 'A', code: '.-' },
    { char: ' ', code: null },
    { char: ' ', code: null },
    { char: 'B', code: '-...' },
    { char: ' ', code: null },
  ]);
  assert.equal(normalized[0].char, 'A', 'Leading gap should be stripped');
  assert.equal(normalized[normalized.length - 1].code, null, 'Single trailing word gap should be preserved');
  assert.equal(normalized.filter((tok) => tok.code === null).length, 2, 'Duplicate internal gaps should collapse while preserving trailing gap');
  console.log('✓ morseCode token encoding and gap normalization validated.');

  // 3. 目标时间轴推演验证
  const timelineA = generateTargetTimeline({ text: 'A', wpm: 20 });
  assert.equal(timelineA.pulses.length, 2);
  assert.equal(timelineA.pulses[0].type, 'DOT');
  assert.equal(timelineA.pulses[0].duration, 60);
  assert.equal(timelineA.pulses[1].type, 'DASH');
  assert.equal(timelineA.gaps.length, 2);
  assert.equal(timelineA.gaps[0].type, 'ELEMENT_GAP');
  assert.equal(timelineA.gaps[0].duration, 60);
  assert.equal(timelineA.gaps[1].type, 'CHAR_GAP');
  assert.equal(timelineA.gaps[1].duration, 180);

  const timelineCQ = generateTargetTimeline({ text: 'CQ', wpm: 20 });
  assert.ok(timelineCQ.pulses.length > 5);
  const charGaps = timelineCQ.gaps.filter((g) => g.type === 'CHAR_GAP');
  assert.equal(charGaps.length, 2);
  assert.equal(charGaps[0].duration, 180);
  console.log('✓ Target timeline pulses and gaps generation validated.');

  // 4. 数字不同模式与 startIndex 切片对齐验证
  const timelineLong = generateTargetTimeline({ text: '1', wpm: 20, numberMode: 'long' });
  const timelineShort5 = generateTargetTimeline({ text: '1', wpm: 20, numberMode: 'short5' });
  assert.equal(timelineLong.pulses.length, 5);
  assert.equal(timelineShort5.pulses.length, 2);

  const testText = 'CQ CQ DE BG5AV 73 88';
  const testTimeline = generateTargetTimeline({ text: testText, wpm: 20, numberMode: 'long' });
  // 首字 'C' (-.-.) 持续 (3+1+1+1+3+1+1)*60 = 660ms，加间隙 180ms = 840ms
  assert.equal(testTimeline.tokenAnchorMap[0].start, 0);
  assert.equal(testTimeline.tokenAnchorMap[1].start, 840);

  const timelineFromQ = generateTargetTimeline({ text: testText, wpm: 20, numberMode: 'long', startIndex: 1 });
  assert.equal(timelineFromQ.pulses[0].char, 'Q');
  assert.equal(timelineFromQ.pulses[0].start, 0);
  console.log('✓ Number modes, zero-drift anchor alignment & startIndex slicing validated.');

  // 5. 用户原始事件提取与客观时长识别验证
  const rawEventsWithTime = [
    { time: 0, state: 'DOWN' },
    { time: 0, duration: 60, state: 'UP' },
    { time: 120, state: 'DOWN' },
    { time: 120, duration: 180, state: 'UP' },
  ];
  const { pulses: pulsesWithTime, gaps: gapsWithTime } = extractUserPulsesAndGaps(rawEventsWithTime, 0);
  assert.equal(pulsesWithTime.length, 2);
  assert.equal(pulsesWithTime[0].duration, 60);
  assert.equal(pulsesWithTime[1].start, 120);
  assert.equal(pulsesWithTime[1].duration, 180);
  assert.equal(gapsWithTime.length, 1);
  assert.equal(gapsWithTime[0].duration, 60);

  const objectiveAnalysis = analyzeSession({
    targetTimeline: timelineA,
    userEvents: [
      { time: 0, state: 'DOWN' },
      { time: 0, duration: 65, state: 'UP' },
      { time: 120, state: 'DOWN' },
      { time: 120, duration: 175, state: 'UP' },
    ],
    sessionStartTime: 0,
  });
  assert.equal(objectiveAnalysis.accuracyRate, 100);
  assert.equal(objectiveAnalysis.matchedCount, 2);

  const analysis = analyzeSession({
    targetTimeline: timelineA,
    userEvents: rawEventsWithTime,
    sessionStartTime: 0,
  });
  assert.equal(analysis.completionRate, 100);
  assert.equal(analysis.dotDashRatio, 3);
  assert.equal(analysis.dotDeviation, 0);
  assert.equal(analysis.dashDeviation, 0);
  assert.equal(analysis.grade, 'S');
  assert.equal(analysis.accuracyRate, 100);
  assert.ok(analysis.overallScore >= 90);
  console.log('✓ Event extraction, objective matching & scoring validated.');

  // 6. 空事件与畸形参数容灾验证（单对象签名）
  const emptyAnalysis = analyzeSession({ targetTimeline: timelineA, userEvents: [], sessionStartTime: 1000 });
  assert.equal(emptyAnalysis.completionRate, 0);
  assert.equal(emptyAnalysis.accuracyRate, 0);
  assert.equal(emptyAnalysis.matchedCount, 0);
  assert.equal(emptyAnalysis.overallScore, 0);
  assert.ok(Array.isArray(emptyAnalysis.userPulses) && Array.isArray(emptyAnalysis.userGaps));
  assert.equal(emptyAnalysis.grade, 'D');

  const fractionalEmpty = analyzeSession({
    targetTimeline: generateTargetTimeline({ text: 'A', wpm: 18 }),
    userEvents: [],
    sessionStartTime: 0,
  });
  assert.ok(Number.isInteger(fractionalEmpty.unitMs));

  const nullAnalysis = analyzeSession(null);
  assert.equal(nullAnalysis.grade, 'D');
  assert.equal(nullAnalysis.totalTargetPulses, 0);

  const undefinedAnalysis = analyzeSession(undefined);
  assert.equal(undefinedAnalysis.grade, 'D');
  console.log('✓ Empty events & malformed input resilience validated.');

  console.log('All CW Follow Training behavioral unit tests passed successfully!\n');
}

test('CW follow training behavioral logic', testFollowTrainingLogic);
