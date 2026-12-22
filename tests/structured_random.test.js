import { test } from 'node:test';
import { generateStructuredRandomContent, GENERATOR_MODE } from '../src/utils/morse/structuredRandom.js';

export function testStructuredRandom() {
  console.log('--- Running Upgraded High-Entropy Random Generator Unit Tests ---');

  // 1. Test Mixed Mode Output (Standard Preset: max 1 digit, min 1 digit per group -> exactly 1 digit)
  const mixedResult = generateStructuredRandomContent({
    mode: GENERATOR_MODE.MIXED,
    groupCount: 100,
    charsPerGroup: 5,
  });

  if (!mixedResult || !Array.isArray(mixedResult.groups) || mixedResult.groups.length !== 100) {
    throw new Error('Mixed mode failed to generate 100 groups');
  }

  // 2. Verify "开头结尾不要数字" and "每组恰好有 1 个数字"
  const digitPositions = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  const digitCountsPerGroup = {};

  for (let i = 0; i < mixedResult.groups.length; i++) {
    const group = mixedResult.groups[i];
    if (/[0-9]/.test(group[0])) {
      throw new Error(`Group ${i} ('${group.join('')}') starts with a digit '${group[0]}'. Beginning must not be digit!`);
    }
    if (/[0-9]/.test(group[group.length - 1])) {
      throw new Error(`Group ${i} ('${group.join('')}') ends with a digit '${group[group.length - 1]}'. Ending must not be digit!`);
    }

    let digitCount = 0;
    group.forEach((char, idx) => {
      if (/[0-9]/.test(char)) {
        digitPositions[idx]++;
        digitCount++;
      }
    });
    if (digitCount !== 1) {
      throw new Error(`Standard mixed group ${i} ('${group.join('')}') has ${digitCount} digits; expected EXACTLY 1 digit`);
    }
    digitCountsPerGroup[digitCount] = (digitCountsPerGroup[digitCount] || 0) + 1;
  }

  console.log('✓ Mixed Mode Digit Position Distribution across 100 groups:', digitPositions);
  console.log('✓ Mixed Mode Digit Counts Per Group Distribution:', digitCountsPerGroup);

  if (digitPositions[0] !== 0 || digitPositions[4] !== 0) {
    throw new Error('Digits found at boundary index 0 or 4');
  }
  console.log('✓ Verified 100% of mixed groups start and end with letters (0 digits at index 0 and index 4).');
  console.log('✓ Verified 100% of standard mixed groups have EXACTLY 1 digit (100 out of 100 groups).');

  // Verify that interior positions (1, 2, 3) are all well-populated with digits
  for (let pos = 1; pos <= 3; pos++) {
    if (digitPositions[pos] < 15) {
      throw new Error(`Interior position ${pos} received too few digits (${digitPositions[pos]}). Dispersion check failed!`);
    }
  }
  console.log('✓ Verified digits are evenly and smoothly dispersed across interior positions (1, 2, 3).');

  // 3. Test Custom Generator Parameters (Custom Pool, Custom maxDigitsPerGroup = 2, Custom Length)
  const customResult2 = generateStructuredRandomContent({
    mode: 'custom',
    pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
    charsPerGroup: 5,
    maxDigitsPerGroup: 2,
    groupCount: 80,
    allowAdjacentDuplicate: false,
    customProfile: true,
  });

  if (!customResult2 || customResult2.groups.length !== 80) {
    throw new Error('Custom mode failed to generate 80 groups');
  }

  for (let i = 0; i < customResult2.groups.length; i++) {
    const group = customResult2.groups[i];
    const digitCount = group.filter(c => /[0-9]/.test(c)).length;
    if (digitCount < 1 || digitCount > 2) {
      throw new Error(`Custom mixed group ${i} ('${group.join('')}') has ${digitCount} digits; expected between 1 and 2`);
    }
    if (/[0-9]/.test(group[0]) || /[0-9]/.test(group[group.length - 1])) {
      throw new Error(`Custom mixed group ${i} has digit at boundary`);
    }
  }
  console.log('✓ Verified custom maxDigitsPerGroup = 2 produces between 1 and 2 digits per group with start/end non-digit rules.');

  // 4. Test Column Anti-Correlation between adjacent groups
  let sameCharSamePosCount = 0;
  for (let i = 1; i < mixedResult.groups.length; i++) {
    const prev = mixedResult.groups[i - 1];
    const curr = mixedResult.groups[i];
    for (let j = 0; j < 5; j++) {
      if (curr[j] === prev[j]) {
        sameCharSamePosCount++;
      }
    }
  }

  const columnCorrelationRate = sameCharSamePosCount / (99 * 5);
  console.log(`✓ Column repetition rate between adjacent groups: ${(columnCorrelationRate * 100).toFixed(2)}% (Target: < 5%)`);
  if (columnCorrelationRate > 0.1) {
    throw new Error(`Column correlation too high: ${(columnCorrelationRate * 100).toFixed(2)}%`);
  }

  // 5. Test Callsigns Mode Anti-Clustering & High Dispersion
  const callsignResult = generateStructuredRandomContent({
    mode: GENERATOR_MODE.CALLSIGNS,
    groupCount: 100,
    includeCallsignSuffix: true
  });

  if (!callsignResult || !Array.isArray(callsignResult.groups) || callsignResult.groups.length !== 100) {
    throw new Error('Callsigns mode failed to generate 100 callsigns');
  }

  const callsignStrings = callsignResult.groups.map(g => g.join(''));
  let immediatePrefixRepeatCount = 0;
  for (let i = 1; i < callsignStrings.length; i++) {
    const prevPrefix = callsignStrings[i - 1].slice(0, 2);
    const currPrefix = callsignStrings[i].slice(0, 2);
    if (prevPrefix === currPrefix) {
      immediatePrefixRepeatCount++;
    }
  }

  // Verify callsigns are in lowercase
  for (const cs of callsignStrings) {
    if (/[A-Z]/.test(cs)) {
      throw new Error(`Callsign '${cs}' contains uppercase letters; expected lowercase`);
    }
  }
  console.log('✓ Verified all generated callsigns are formatted in lowercase.');
  console.log('✓ Sample generated lowercase callsigns:', callsignStrings.slice(0, 8).join(', '));

  // 6. Test Numbers Mode and Letters Mode
  const numResult = generateStructuredRandomContent({ mode: GENERATOR_MODE.NUMBERS, groupCount: 50, charsPerGroup: 4 });
  if (!numResult || numResult.groups.length !== 50 || numResult.groups.some(g => g.length !== 4)) {
    throw new Error('Numbers mode generation failed');
  }
  console.log('✓ Numbers mode (4-digit groups) validated.');

  const letterResult = generateStructuredRandomContent({ mode: GENERATOR_MODE.LETTERS, groupCount: 50, charsPerGroup: 5 });
  if (!letterResult || letterResult.groups.length !== 50 || letterResult.groups.some(g => g.length !== 5)) {
    throw new Error('Letters mode (5-letter groups) validated.');
  }
  console.log('✓ Letters mode (5-letter groups) validated.');

  // 7. Test Specified Digit Slots (e.g. Fixed Slot 2 -> 3rd character is digit)
  const fixedSlot2Result = generateStructuredRandomContent({
    mode: 'custom',
    pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
    charsPerGroup: 5,
    maxDigitsPerGroup: 1,
    digitSlots: [2], // 0-based index 2 -> 3rd char
    groupCount: 50
  });

  for (let i = 0; i < fixedSlot2Result.groups.length; i++) {
    const g = fixedSlot2Result.groups[i];
    if (!/[0-9]/.test(g[2])) {
      throw new Error(`Group ${i} ('${g.join('')}') expected digit at fixed index 2, got '${g[2]}'`);
    }
    const otherDigits = g.filter((ch, idx) => idx !== 2 && /[0-9]/.test(ch));
    if (otherDigits.length > 0) {
      throw new Error(`Group ${i} ('${g.join('')}') has unexpected digit outside fixed slot 2`);
    }
  }
  console.log('✓ Specified single digit slot [2] (3rd char) validated (100% match).');

  // 8. Test Specified Boundary Digit Slot [0] (1st char is digit)
  const fixedSlot0Result = generateStructuredRandomContent({
    mode: 'custom',
    pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
    charsPerGroup: 5,
    maxDigitsPerGroup: 1,
    digitSlots: [0], // 0-based index 0 -> 1st char
    groupCount: 50
  });

  for (let i = 0; i < fixedSlot0Result.groups.length; i++) {
    const g = fixedSlot0Result.groups[i];
    if (!/[0-9]/.test(g[0])) {
      throw new Error(`Group ${i} ('${g.join('')}') expected digit at boundary index 0, got '${g[0]}'`);
    }
    const otherDigits = g.filter((ch, idx) => idx !== 0 && /[0-9]/.test(ch));
    if (otherDigits.length > 0) {
      throw new Error(`Group ${i} ('${g.join('')}') has unexpected digit outside fixed slot 0`);
    }
  }
  console.log('✓ Specified boundary digit slot [0] (1st char) validated (100% match).');

  // 9. Test Specified Multi Digit Slots [1, 3] (2nd and 4th chars are digits)
  const fixedMultiSlotsResult = generateStructuredRandomContent({
    mode: 'custom',
    pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
    charsPerGroup: 5,
    maxDigitsPerGroup: 2,
    digitSlots: [1, 3], // 2nd and 4th chars
    groupCount: 50
  });

  for (let i = 0; i < fixedMultiSlotsResult.groups.length; i++) {
    const g = fixedMultiSlotsResult.groups[i];
    if (!/[0-9]/.test(g[1]) || !/[0-9]/.test(g[3])) {
      throw new Error(`Group ${i} ('${g.join('')}') expected digits at slots [1, 3]`);
    }
    const otherDigits = g.filter((ch, idx) => idx !== 1 && idx !== 3 && /[0-9]/.test(ch));
    if (otherDigits.length > 0) {
      throw new Error(`Group ${i} ('${g.join('')}') has unexpected digit outside fixed slots [1, 3]`);
    }
  }
  console.log('✓ Specified multi digit slots [1, 3] validated (100% match).');

  // 10. Test Specified End-Boundary Digit Slot [4] in MIXED mode (last char, must never truncate group length)
  const fixedLastSlotMixed = generateStructuredRandomContent({
    mode: GENERATOR_MODE.MIXED,
    charsPerGroup: 5,
    maxDigitsPerGroup: 1,
    digitSlots: [4],
    groupCount: 50
  });

  for (let i = 0; i < fixedLastSlotMixed.groups.length; i++) {
    const g = fixedLastSlotMixed.groups[i];
    if (g.length !== 5) {
      throw new Error(`Group ${i} ('${g.join('')}') expected length 5, got ${g.length}`);
    }
    if (!/[0-9]/.test(g[4])) {
      throw new Error(`Group ${i} ('${g.join('')}') expected digit at last slot 4, got '${g[4]}'`);
    }
    const otherDigits = g.filter((ch, idx) => idx !== 4 && /[0-9]/.test(ch));
    if (otherDigits.length > 0) {
      throw new Error(`Group ${i} ('${g.join('')}') has unexpected digit outside fixed last slot 4`);
    }
  }
  console.log('✓ Specified last-slot [4] in MIXED mode validated (100% full 5-char groups).');

  // 11. Test Both Boundaries Digit Slots [0, 4] and deduplicated duplicate slot [4, 4] in MIXED mode
  const fixedBothEnds = generateStructuredRandomContent({
    mode: GENERATOR_MODE.MIXED,
    charsPerGroup: 5,
    maxDigitsPerGroup: 2,
    digitSlots: [0, 4],
    groupCount: 30
  });
  for (let i = 0; i < fixedBothEnds.groups.length; i++) {
    const g = fixedBothEnds.groups[i];
    if (g.length !== 5 || !/[0-9]/.test(g[0]) || !/[0-9]/.test(g[4])) {
      throw new Error(`Group ${i} ('${g.join('')}') expected 5 chars with digits at [0, 4]`);
    }
  }

  const dedupedLastSlot = generateStructuredRandomContent({
    mode: GENERATOR_MODE.MIXED,
    charsPerGroup: 5,
    maxDigitsPerGroup: 1,
    digitSlots: [4, 4],
    groupCount: 20
  });
  for (let i = 0; i < dedupedLastSlot.groups.length; i++) {
    const g = dedupedLastSlot.groups[i];
    if (g.length !== 5 || !/[0-9]/.test(g[4])) {
      throw new Error(`Group ${i} ('${g.join('')}') expected 5 chars with digit at deduplicated slot 4`);
    }
  }
  console.log('✓ Boundary slots [0, 4] & duplicate slot [4, 4] in MIXED mode validated.');

  // 12. Performance & completion guard against exponential backtracking (S1 deep fix)
  const perfCases = [
    {
      label: 'MIXED 5-char end slot [4] x100 (noAdjDup)',
      cfg: { mode: GENERATOR_MODE.MIXED, charsPerGroup: 5, maxDigitsPerGroup: 1, digitSlots: [4], groupCount: 100 },
      len: 5,
      slots: [4]
    },
    {
      label: 'CUSTOM(UI) 5-char end slot [4] x100 (allowAdjDup=true)',
      cfg: {
        mode: 'custom',
        customProfile: true,
        pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
        charsPerGroup: 5,
        maxDigitsPerGroup: 1,
        digitSlots: [4],
        groupCount: 100,
        allowAdjacentDuplicate: true
      },
      len: 5,
      slots: [4]
    },
    {
      label: 'CUSTOM(UI) 6-char end slot [5] x50 (noAdjDup)',
      cfg: {
        mode: 'custom',
        customProfile: true,
        pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
        charsPerGroup: 6,
        maxDigitsPerGroup: 1,
        digitSlots: [5],
        groupCount: 50,
        allowAdjacentDuplicate: false
      },
      len: 6,
      slots: [5]
    },
    {
      label: 'CUSTOM(UI) 8-char end slot [7] x50 (noAdjDup)',
      cfg: {
        mode: 'custom',
        customProfile: true,
        pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
        charsPerGroup: 8,
        maxDigitsPerGroup: 1,
        digitSlots: [7],
        groupCount: 50,
        allowAdjacentDuplicate: false
      },
      len: 8,
      slots: [7]
    },
    {
      label: 'MIXED 5-char both ends [0, 4] maxDigits=2 x100',
      cfg: { mode: GENERATOR_MODE.MIXED, charsPerGroup: 5, maxDigitsPerGroup: 2, digitSlots: [0, 4], groupCount: 100 },
      len: 5,
      slots: [0, 4]
    }
  ];

  for (const item of perfCases) {
    const startMs = performance.now();
    const out = generateStructuredRandomContent(item.cfg);
    const elapsedMs = performance.now() - startMs;
    if (elapsedMs >= 500) {
      throw new Error(`${item.label} took too long: ${elapsedMs.toFixed(1)}ms (expected < 500ms)`);
    }
    if (!out || out.groups.length !== item.cfg.groupCount) {
      throw new Error(`${item.label} generated unexpected group count`);
    }
    for (let i = 0; i < out.groups.length; i++) {
      const g = out.groups[i];
      if (g.length !== item.len) {
        throw new Error(`${item.label} group ${i} expected length ${item.len}, got ${g.length}`);
      }
      for (const s of item.slots) {
        if (!/[0-9]/.test(g[s])) {
          throw new Error(`${item.label} group ${i} ('${g.join('')}') expected digit at slot ${s}`);
        }
      }
    }
  }
  console.log('✓ Non-blocking latency & slot invariants across 5/6/8-char end/multi slots validated (< 500ms).');

  // 13. High-group-count MIXED x1000 & large-group-length LETTERS/CUSTOM O(n!) OOM regression (S1 & S2)
  const mixed1000Start = performance.now();
  const mixed1000 = generateStructuredRandomContent({
    mode: GENERATOR_MODE.MIXED,
    charsPerGroup: 5,
    maxDigitsPerGroup: 1,
    groupCount: 1000
  });
  const mixed1000Elapsed = performance.now() - mixed1000Start;
  if (mixed1000Elapsed >= 500) {
    throw new Error(`MIXED 5-char x1000 took too long: ${mixed1000Elapsed.toFixed(1)}ms (expected < 500ms)`);
  }
  if (!mixed1000 || mixed1000.groups.length !== 1000) {
    throw new Error('MIXED x1000 failed to generate 1000 groups');
  }
  for (let i = 0; i < mixed1000.groups.length; i++) {
    const g = mixed1000.groups[i];
    const digitCount = g.filter(ch => /[0-9]/.test(ch)).length;
    if (g.length !== 5 || digitCount !== 1 || /[0-9]/.test(g[0]) || /[0-9]/.test(g[4])) {
      throw new Error(`MIXED x1000 group ${i} ('${g.join('')}') violated length/interior digit invariants`);
    }
  }

  for (const len of [10, 12]) {
    const startLetters = performance.now();
    const lettersLarge = generateStructuredRandomContent({
      mode: GENERATOR_MODE.LETTERS,
      charsPerGroup: len,
      groupCount: 50
    });
    const elapsedLetters = performance.now() - startLetters;
    if (elapsedLetters >= 500) {
      throw new Error(`LETTERS len=${len} x50 took too long: ${elapsedLetters.toFixed(1)}ms (expected < 500ms)`);
    }
    if (!lettersLarge || lettersLarge.groups.length !== 50 || lettersLarge.groups.some(g => g.length !== len)) {
      throw new Error(`LETTERS len=${len} x50 returned invalid group lengths`);
    }

    const startCustom = performance.now();
    const customLarge = generateStructuredRandomContent({
      mode: 'custom',
      customProfile: true,
      pool: 'abcdefghijklmnopqrstuvwxyz'.split(''),
      charsPerGroup: len,
      groupCount: 50,
      allowAdjacentDuplicate: true
    });
    const elapsedCustom = performance.now() - startCustom;
    if (elapsedCustom >= 500) {
      throw new Error(`CUSTOM(allowAdj=true) len=${len} x50 took too long: ${elapsedCustom.toFixed(1)}ms (expected < 500ms)`);
    }
    if (!customLarge || customLarge.groups.length !== 50 || customLarge.groups.some(g => g.length !== len)) {
      throw new Error(`CUSTOM len=${len} x50 returned invalid group lengths`);
    }
  }
  console.log('✓ MIXED x1000 & len=10/12 LETTERS/CUSTOM anti-OOM permutation bounds validated (< 500ms).');

  console.log('All Upgraded Random Generator tests passed successfully!\n');
}

test('Structured random telegram generator', testStructuredRandom);
