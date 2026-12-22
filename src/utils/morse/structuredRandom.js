export const GENERATOR_MODE = {
  NUMBERS: 'numbers',
  LETTERS: 'letters',
  MIXED: 'mixed',
  CALLSIGNS: 'callsigns',
  CUSTOM: 'custom',
};

const DEFAULT_GROUP_LENGTH = {
  [GENERATOR_MODE.NUMBERS]: 4,
  [GENERATOR_MODE.LETTERS]: 5,
  [GENERATOR_MODE.MIXED]: 5,
  [GENERATOR_MODE.CALLSIGNS]: 5,
};

const DIGITS = '0123456789'.split('');
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');
const ALPHANUMERIC = [...DIGITS, ...LETTERS];

// 基础均衡权重（微调各字符配额比例）
const DIGIT_BASE_WEIGHTS = Object.freeze({
  '0': 0.944, '1': 0.917, '2': 0.942, '3': 1.083, '4': 1.053,
  '5': 1.003, '6': 1.069, '7': 1.083, '8': 0.944, '9': 0.961,
});

const LETTER_BASE_WEIGHTS = Object.freeze({
  a: 0.983, b: 1.056, c: 1.056, d: 1.009, e: 1.009, f: 0.931,
  g: 0.952, h: 1.051, i: 1.019, j: 0.988, k: 1.009, l: 1.025,
  m: 1.030, n: 0.863, o: 1.087, p: 1.035, q: 1.119, r: 1.009,
  s: 0.999, t: 0.884, u: 1.025, v: 1.019, w: 0.999, x: 0.884,
  y: 1.046, z: 0.915,
});

const BASE_PROFILES = Object.freeze({
  [GENERATOR_MODE.NUMBERS]: {
    pool: DIGITS,
    charsPerGroup: 4,
    allowAdjacentDuplicate: false,
  },
  [GENERATOR_MODE.LETTERS]: {
    pool: LETTERS,
    charsPerGroup: 5,
    allowAdjacentDuplicate: true,
  },
  [GENERATOR_MODE.MIXED]: {
    pool: ALPHANUMERIC,
    charsPerGroup: 5,
    allowAdjacentDuplicate: false,
  },
});

const MAX_GROUP_ATTEMPTS = 8;

// ITU RR Art 19.68 禁用后缀（Q 简语 QRA-QUZ 与遇险/紧急信号）
const FORBIDDEN_SUFFIXES = new Set([
  'SOS', 'XXX', 'TTT',
  'QRA', 'QRB', 'QRC', 'QRD', 'QRE', 'QRF', 'QRG', 'QRH', 'QRI', 'QRJ', 'QRK', 'QRL', 'QRM', 'QRN', 'QRO', 'QRP', 'QRQ', 'QRR', 'QRS', 'QRT', 'QRU', 'QRV', 'QRW', 'QRX', 'QRY', 'QRZ',
  'QSA', 'QSB', 'QSC', 'QSD', 'QSE', 'QSF', 'QSG', 'QSH', 'QSI', 'QSJ', 'QSK', 'QSL', 'QSM', 'QSN', 'QSO', 'QSP', 'QSQ', 'QSR', 'QSS', 'QST', 'QSU', 'QSV', 'QSW', 'QSX', 'QSY', 'QSZ',
  'QTA', 'QTB', 'QTC', 'QTD', 'QTE', 'QTF', 'QTG', 'QTH', 'QTI', 'QTJ', 'QTK', 'QTL', 'QTM', 'QTN', 'QTO', 'QTP', 'QTQ', 'QTR', 'QTS', 'QTT', 'QTU', 'QTV', 'QTW', 'QTX', 'QTY', 'QTZ',
  'QUA', 'QUB', 'QUC', 'QUD', 'QUE', 'QUF', 'QUG', 'QUH', 'QUI', 'QUJ', 'QUK', 'QUL', 'QUM', 'QUN', 'QUO', 'QUP', 'QUQ', 'QUR', 'QUS', 'QUT', 'QUU', 'QUV', 'QUW', 'QUX', 'QUY', 'QUZ',
]);

// ITU 常见业余无线电呼号前缀与权重
const CALLSIGN_PREFIX_WEIGHTED = [
  // 中国（CRAC 分配）约 35%
  { prefix: 'BG', weight: 12, needDigit: true },
  { prefix: 'BH', weight: 10, needDigit: true },
  { prefix: 'BD', weight: 5, needDigit: true },
  { prefix: 'BA', weight: 3, needDigit: true },
  { prefix: 'BY', weight: 3, needDigit: true },
  { prefix: 'BI', weight: 1, needDigit: true },
  { prefix: 'VR2', weight: 2, needDigit: false },
  { prefix: 'XX9', weight: 1, needDigit: false },
  // 美国（FCC Part 97）约 25%
  { prefix: 'W', weight: 5, needDigit: true },
  { prefix: 'K', weight: 5, needDigit: true },
  { prefix: 'N', weight: 4, needDigit: true },
  { prefix: 'AA', weight: 1, needDigit: true },
  { prefix: 'AB', weight: 1, needDigit: true },
  { prefix: 'AC', weight: 1, needDigit: true },
  { prefix: 'AD', weight: 1, needDigit: true },
  { prefix: 'AF', weight: 1, needDigit: true },
  { prefix: 'AG', weight: 1, needDigit: true },
  { prefix: 'WA', weight: 2, needDigit: true },
  { prefix: 'WB', weight: 2, needDigit: true },
  { prefix: 'KA', weight: 2, needDigit: true },
  { prefix: 'KB', weight: 2, needDigit: true },
  { prefix: 'KC', weight: 2, needDigit: true },
  { prefix: 'KD', weight: 2, needDigit: true },
  { prefix: 'KE', weight: 1, needDigit: true },
  { prefix: 'KF', weight: 1, needDigit: true },
  { prefix: 'KG', weight: 1, needDigit: true },
  { prefix: 'KI', weight: 1, needDigit: true },
  { prefix: 'KJ', weight: 1, needDigit: true },
  { prefix: 'KK', weight: 1, needDigit: true },
  { prefix: 'KL', weight: 1, needDigit: true },
  { prefix: 'KM', weight: 1, needDigit: true },
  { prefix: 'KN', weight: 1, needDigit: true },
  { prefix: 'KO', weight: 1, needDigit: true },
  { prefix: 'KP', weight: 1, needDigit: true },
  { prefix: 'KQ', weight: 1, needDigit: true },
  { prefix: 'KR', weight: 1, needDigit: true },
  { prefix: 'KS', weight: 1, needDigit: true },
  { prefix: 'KT', weight: 1, needDigit: true },
  { prefix: 'KU', weight: 1, needDigit: true },
  { prefix: 'KV', weight: 1, needDigit: true },
  { prefix: 'KW', weight: 1, needDigit: true },
  { prefix: 'KX', weight: 1, needDigit: true },
  { prefix: 'KY', weight: 1, needDigit: true },
  { prefix: 'KZ', weight: 1, needDigit: true },
  // 日本（JARL 分配）约 15%
  { prefix: 'JA', weight: 4, needDigit: true },
  { prefix: 'JH', weight: 2, needDigit: true },
  { prefix: 'JR', weight: 2, needDigit: true },
  { prefix: 'JE', weight: 1, needDigit: true },
  { prefix: 'JF', weight: 1, needDigit: true },
  { prefix: 'JG', weight: 1, needDigit: true },
  { prefix: 'JI', weight: 1, needDigit: true },
  { prefix: 'JJ', weight: 1, needDigit: true },
  { prefix: 'JK', weight: 1, needDigit: true },
  { prefix: 'JL', weight: 1, needDigit: true },
  { prefix: 'JM', weight: 1, needDigit: true },
  { prefix: 'JN', weight: 1, needDigit: true },
  { prefix: 'JO', weight: 1, needDigit: true },
  { prefix: 'JP', weight: 1, needDigit: true },
  { prefix: 'JQ', weight: 1, needDigit: true },
  { prefix: 'JS', weight: 1, needDigit: true },
  { prefix: '7K', weight: 1, needDigit: true },
  { prefix: '7L', weight: 1, needDigit: true },
  { prefix: '7M', weight: 1, needDigit: true },
  { prefix: '7N', weight: 1, needDigit: true },
  // 欧洲及全球 DX 约 25%
  { prefix: 'DL', weight: 3, needDigit: true },
  { prefix: 'DK', weight: 2, needDigit: true },
  { prefix: 'DF', weight: 2, needDigit: true },
  { prefix: 'DG', weight: 1, needDigit: true },
  { prefix: 'DH', weight: 1, needDigit: true },
  { prefix: 'DO', weight: 1, needDigit: true },
  { prefix: 'G', weight: 3, needDigit: true },
  { prefix: 'M', weight: 2, needDigit: true },
  { prefix: '2E', weight: 1, needDigit: true },
  { prefix: 'F', weight: 2, needDigit: true },
  { prefix: 'I', weight: 2, needDigit: true },
  { prefix: 'IK', weight: 1, needDigit: true },
  { prefix: 'IZ', weight: 1, needDigit: true },
  { prefix: 'EA', weight: 2, needDigit: true },
  { prefix: 'EB', weight: 1, needDigit: true },
  { prefix: 'OH', weight: 1, needDigit: true },
  { prefix: 'SM', weight: 1, needDigit: true },
  { prefix: 'SP', weight: 1, needDigit: true },
  { prefix: 'OK', weight: 1, needDigit: true },
  { prefix: 'OM', weight: 1, needDigit: true },
  { prefix: 'HA', weight: 1, needDigit: true },
  { prefix: 'YO', weight: 1, needDigit: true },
  { prefix: 'LZ', weight: 1, needDigit: true },
  { prefix: 'SV', weight: 1, needDigit: true },
  { prefix: 'OE', weight: 1, needDigit: true },
  { prefix: 'S5', weight: 1, needDigit: true },
  { prefix: '9A', weight: 1, needDigit: true },
  { prefix: 'HB9', weight: 1, needDigit: false },
  { prefix: '4X', weight: 1, needDigit: true },
  { prefix: '4Z', weight: 1, needDigit: true },
  { prefix: '9V1', weight: 1, needDigit: false },
  { prefix: '9M2', weight: 1, needDigit: false },
  { prefix: 'VK', weight: 2, needDigit: true },
  { prefix: 'ZL', weight: 1, needDigit: true },
  { prefix: 'PY', weight: 2, needDigit: true },
  { prefix: 'LU', weight: 1, needDigit: true },
  { prefix: 'VE', weight: 2, needDigit: true },
  { prefix: 'VA', weight: 1, needDigit: true },
  { prefix: 'RA', weight: 2, needDigit: true },
  { prefix: 'RU', weight: 2, needDigit: true },
  { prefix: 'RX', weight: 2, needDigit: true },
  { prefix: 'UA', weight: 2, needDigit: true },
];

const PORTABLE_SUFFIX_POOL = [
  '/1', '/2', '/3', '/4', '/5', '/6', '/7', '/8', '/9', '/0',
  '/P', '/P', '/P', '/M', '/M', '/QRP', '/MM', '/AM',
];

const UPPER_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function isValidMode(mode) {
  return mode === GENERATOR_MODE.NUMBERS
    || mode === GENERATOR_MODE.LETTERS
    || mode === GENERATOR_MODE.MIXED
    || mode === GENERATOR_MODE.CALLSIGNS
    || mode === GENERATOR_MODE.CUSTOM;
}

function isDigitChar(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

function isLetterChar(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function shuffle(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function resolveProfile(mode, config) {
  if (mode === GENERATOR_MODE.CUSTOM || config.customProfile) {
    const rawPool = config.pool && config.pool.length > 0 ? config.pool : ALPHANUMERIC;
    const pool = Array.isArray(rawPool) ? rawPool : String(rawPool).split('');
    return {
      pool,
      charsPerGroup: Number(config.charsPerGroup) || 4,
      allowAdjacentDuplicate: config.allowAdjacentDuplicate ?? false,
    };
  }
  return BASE_PROFILES[mode] || null;
}

function buildWeights(pool, config) {
  const weights = new Map();
  for (const ch of pool) {
    weights.set(ch, DIGIT_BASE_WEIGHTS[ch] || LETTER_BASE_WEIGHTS[ch] || 1);
  }
  const { enableTargetChars, targetChars, targetWeight = 3 } = config;
  if (!enableTargetChars || typeof targetChars !== 'string' || targetWeight <= 1) {
    return weights;
  }
  const uniqueTargets = new Set(targetChars.toLowerCase().split(''));
  for (const ch of uniqueTargets) {
    if (weights.has(ch)) {
      weights.set(ch, weights.get(ch) * targetWeight);
    }
  }
  return weights;
}

/** 按最大余数法为指定字符子池分配总计 targetCount 个均衡配额 */
function allocateSubPoolQuotas(subPool, targetCount, weights, random) {
  const counts = new Map();
  if (subPool.length === 0 || targetCount <= 0) {
    for (const ch of subPool) counts.set(ch, 0);
    return counts;
  }
  const totalWeight = subPool.reduce((sum, ch) => sum + (weights.get(ch) || 1), 0);
  const quotas = subPool.map((ch) => {
    const exact = (targetCount * (weights.get(ch) || 1)) / totalWeight;
    const base = Math.floor(exact);
    return { ch, count: base, remainder: exact - base };
  });
  let assigned = quotas.reduce((sum, item) => sum + item.count, 0);
  const byRemainder = shuffle(quotas, random).sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; assigned < targetCount; i++, assigned++) {
    byRemainder[i % byRemainder.length].count++;
  }
  for (const item of quotas) counts.set(item.ch, item.count);
  return counts;
}

/** 构造所有组共享的字符槽位计划（混合模式支持指定槽位与内部均匀轮换） */
function planGroupDigitSlots({
  groupCount,
  charsPerGroup,
  isMixed,
  minDigitsPerGroup,
  maxDigitsPerGroup,
  specifiedDigitSlots,
  random,
}) {
  if (!isMixed || charsPerGroup < 2 || minDigitsPerGroup <= 0) {
    return null;
  }

  const validSpecified = Array.isArray(specifiedDigitSlots)
    ? Array.from(new Set(specifiedDigitSlots.filter((s) => Number.isInteger(s) && s >= 0 && s < charsPerGroup)))
    : [];

  const interiorSlots = [];
  for (let s = 1; s < charsPerGroup - 1; s++) {
    interiorSlots.push(s);
  }

  const slotUsage = new Array(charsPerGroup).fill(0);
  const plans = new Array(groupCount);
  let lastSlot = -1;

  for (let g = 0; g < groupCount; g++) {
    if (validSpecified.length > 0) {
      if (maxDigitsPerGroup === null || validSpecified.length <= maxDigitsPerGroup) {
        plans[g] = new Set(validSpecified);
      } else {
        plans[g] = new Set(shuffle(validSpecified, random).slice(0, maxDigitsPerGroup));
      }
      continue;
    }

    if (interiorSlots.length === 0) {
      plans[g] = null;
      continue;
    }

    if (maxDigitsPerGroup === 1) {
      // 优先选择使用次数最少且不同于上一组的内部槽位，确保均匀分散
      let pool = interiorSlots.filter((s) => s !== lastSlot);
      if (pool.length === 0) pool = interiorSlots;
      let minUsage = Infinity;
      for (const s of pool) {
        if (slotUsage[s] < minUsage) minUsage = slotUsage[s];
      }
      const leastUsed = pool.filter((s) => slotUsage[s] === minUsage);
      const chosen = leastUsed[Math.floor(random() * leastUsed.length)];
      slotUsage[chosen]++;
      lastSlot = chosen;
      plans[g] = new Set([chosen]);
    } else {
      const count = Math.min(maxDigitsPerGroup || 1, interiorSlots.length);
      plans[g] = new Set(shuffle(interiorSlots, random).slice(0, count));
    }
  }

  return plans;
}

/** 从候选字符子池按剩余配额加权挑选，逐级放宽“近期避让 → 同列避让 → 相邻去重” */
function pickFromQuotaPool(pool, counts, {
  prevChar,
  allowAdjacentDuplicate,
  colChar,
  recentSet,
  random,
}) {
  const weightedPick = (candidates, useReserve) => {
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    if (useReserve) {
      return candidates[Math.floor(random() * candidates.length)];
    }
    let total = 0;
    for (let i = 0; i < candidates.length; i++) {
      total += counts.get(candidates[i]) || 0;
    }
    let r = random() * total;
    for (let i = 0; i < candidates.length; i++) {
      r -= counts.get(candidates[i]) || 0;
      if (r <= 0) return candidates[i];
    }
    return candidates[candidates.length - 1];
  };

  const buildCandidates = (useReserve, enforceAdj, enforceCol, enforceRecent) => {
    const list = [];
    for (let i = 0; i < pool.length; i++) {
      const ch = pool[i];
      if (!useReserve && (counts.get(ch) || 0) <= 0) continue;
      if (enforceAdj && !allowAdjacentDuplicate && ch === prevChar) continue;
      if (enforceCol && colChar && ch === colChar) continue;
      if (enforceRecent && recentSet && recentSet.has(ch)) continue;
      list.push(ch);
    }
    return list;
  };

  // 先在剩余配额池内按严格→宽松过滤
  const tiers = [
    [false, true, true, true],
    [false, true, true, false],
    [false, true, false, false],
    [false, false, false, false],
    // 极端配额耗尽时使用子池兜底，确保绝不截断组长或违反槽位角色
    [true, true, true, false],
    [true, true, false, false],
    [true, false, false, false],
  ];

  for (const [useReserve, enforceAdj, enforceCol, enforceRecent] of tiers) {
    const picked = weightedPick(buildCandidates(useReserve, enforceAdj, enforceCol, enforceRecent), useReserve);
    if (picked !== null) return picked;
  }
  return pool[0] || '';
}

function hasAdjacentDuplicate(chars) {
  for (let i = 1; i < chars.length; i++) {
    if (chars[i] === chars[i - 1]) return true;
  }
  return false;
}

function countColumnCollisions(group, previousGroup) {
  if (!previousGroup) return 0;
  let collisions = 0;
  for (let i = 0; i < group.length; i++) {
    if (group[i] === previousGroup[i]) collisions++;
  }
  return collisions;
}

/** 构造单组（轻量重试：选出无相邻重复、非整组重复且同列冲突最少的候选） */
function buildGroupWithRetries({
  charsPerGroup,
  allowAdjacentDuplicate,
  slotSet,
  digitPool,
  nonDigitPool,
  allPool,
  counts,
  previousGroup,
  recentDigits,
  random,
}) {
  const recentDigitSet = recentDigits.length > 0 ? new Set(recentDigits) : null;
  let bestGroup = null;
  let bestPenalty = Infinity;

  for (let attempt = 0; attempt < MAX_GROUP_ATTEMPTS; attempt++) {
    const group = new Array(charsPerGroup);
    const usedInGroup = new Map();

    for (let pos = 0; pos < charsPerGroup; pos++) {
      let targetPool = allPool;
      let isDigitSlot = false;
      if (slotSet) {
        isDigitSlot = slotSet.has(pos);
        targetPool = isDigitSlot ? digitPool : nonDigitPool;
      }

      const prevChar = pos > 0 ? group[pos - 1] : '';
      const colChar = previousGroup ? previousGroup[pos] : '';
      const ch = pickFromQuotaPool(targetPool, counts, {
        prevChar,
        allowAdjacentDuplicate,
        colChar,
        recentSet: isDigitSlot ? recentDigitSet : null,
        random,
      });

      group[pos] = ch;
      counts.set(ch, (counts.get(ch) || 0) - 1);
      usedInGroup.set(ch, (usedInGroup.get(ch) || 0) + 1);
    }

    // 还原配额，仅在最终选定最佳组时正式扣减
    for (const [ch, delta] of usedInGroup.entries()) {
      counts.set(ch, (counts.get(ch) || 0) + delta);
    }

    const adjPenalty = !allowAdjacentDuplicate && hasAdjacentDuplicate(group) ? 1000 : 0;
    const dupGroupPenalty = previousGroup && group.join('') === previousGroup.join('') ? 500 : 0;
    const colCollisions = countColumnCollisions(group, previousGroup);
    const penalty = adjPenalty + dupGroupPenalty + colCollisions;

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestGroup = group;
      if (penalty === 0) break;
    }
  }

  for (const ch of bestGroup) {
    counts.set(ch, Math.max(0, (counts.get(ch) || 0) - 1));
  }
  return bestGroup;
}

/** 统一呼号生成逻辑（保留 ITU 前缀权重、区号防连、禁用后缀与便携后缀，输出全小写） */
function generateCallsigns(config = {}, options = {}) {
  const { groupCount = 100, includeCallsignSuffix = false } = config;
  const random = options.random || Math.random;
  const groups = [];
  const allChars = [];

  const recentPrefixes = [];
  let lastDigit = null;
  let lastSuffixInitial = '';
  let lastCallsign = '';

  for (let i = 0; i < groupCount; i++) {
    let chosenPrefix = CALLSIGN_PREFIX_WEIGHTED[0];
    let chosenDigit = '';
    let chosenSuffix = 'ABC';
    let candidateLower = '';

    for (let attempt = 0; attempt < 50; attempt++) {
      // 1. 按权重选取前缀，显著抑制近期重复前缀
      let totalWeight = 0;
      const weighted = CALLSIGN_PREFIX_WEIGHTED.map((item) => {
        let w = item.weight;
        if (recentPrefixes.slice(-2).includes(item.prefix)) {
          w *= 0.05;
        } else if (recentPrefixes.slice(-4).includes(item.prefix)) {
          w *= 0.3;
        }
        totalWeight += w;
        return { item, weight: w };
      });

      let r = random() * totalWeight;
      chosenPrefix = weighted[0].item;
      for (const entry of weighted) {
        if (r < entry.weight) {
          chosenPrefix = entry.item;
          break;
        }
        r -= entry.weight;
      }

      const prefix = chosenPrefix.prefix;

      // 2. 选取分区数字（避免连续相同分区号；中国 B 字头优先 1-9）
      if (chosenPrefix.needDigit && !/[0-9]$/.test(prefix)) {
        const digits = prefix.startsWith('B')
          ? (random() < 0.95 ? ['1', '2', '3', '4', '5', '6', '7', '8', '9'] : ['0'])
          : ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
        const filtered = digits.filter((d) => d !== lastDigit);
        const pool = filtered.length > 0 ? filtered : digits;
        chosenDigit = pool[Math.floor(random() * pool.length)];
      } else {
        chosenDigit = '';
      }

      // 3. 构造合法后缀（长度 1~3，相邻去重，排除 ITU 禁用后缀）
      const roll = random();
      const suffixLen = roll < 0.60 ? 3 : (roll < 0.90 ? 2 : 1);
      let suf = '';
      for (let sIdx = 0; sIdx < suffixLen; sIdx++) {
        const prev = suf[suf.length - 1] || '';
        let candidates = UPPER_LETTERS.filter((c) => c !== prev);
        if (sIdx === 0 && lastSuffixInitial) {
          candidates = candidates.filter((c) => c !== lastSuffixInitial);
        }
        if (candidates.length === 0) candidates = UPPER_LETTERS;
        suf += candidates[Math.floor(random() * candidates.length)];
      }
      if (FORBIDDEN_SUFFIXES.has(suf)) continue;

      chosenSuffix = suf;
      let raw = `${prefix}${chosenDigit}${chosenSuffix}`;
      if (includeCallsignSuffix && random() < 0.20) {
        raw += PORTABLE_SUFFIX_POOL[Math.floor(random() * PORTABLE_SUFFIX_POOL.length)];
      }
      candidateLower = raw.toLowerCase();
      if (candidateLower !== lastCallsign) break;
    }

    if (!candidateLower) {
      candidateLower = `${chosenPrefix.prefix}${chosenDigit}${chosenSuffix}`.toLowerCase();
    }

    recentPrefixes.push(chosenPrefix.prefix);
    if (recentPrefixes.length > 6) recentPrefixes.shift();
    lastDigit = chosenDigit;
    lastSuffixInitial = chosenSuffix[0] || '';
    lastCallsign = candidateLower;

    const chars = candidateLower.split('');
    groups.push(chars);
    allChars.push(...chars);
  }

  return { groups, allChars, totalChars: allChars.length };
}

/**
 * 生成结构化随机电报练习字组（槽位驱动 + 均衡配额池 + 轻量防重重试）
 * @param {object} config
 * @param {object} [options]
 * @returns {{ groups: string[][], allChars: string[], totalChars: number } | null}
 */
export function generateStructuredRandomContent(config, options = {}) {
  const { mode = GENERATOR_MODE.NUMBERS, groupCount = 100 } = config;
  if (!isValidMode(mode)) return null;

  if (mode === GENERATOR_MODE.CALLSIGNS) {
    return generateCallsigns(config, options);
  }

  const profile = resolveProfile(mode, config);
  if (!profile) return null;

  const random = options.random || Math.random;
  const safeGroupCount = Math.max(0, Number(groupCount) || 0);
  const charsPerGroup = Number(config.charsPerGroup) || DEFAULT_GROUP_LENGTH[mode] || profile.charsPerGroup;

  const digitPool = profile.pool.filter(isDigitChar);
  const nonDigitPool = profile.pool.filter((ch) => !isDigitChar(ch));
  const hasLetters = profile.pool.some(isLetterChar);
  const isMixed = digitPool.length > 0 && hasLetters;

  let maxDigitsPerGroup = null;
  let minDigitsPerGroup = 0;
  if (config.maxDigitsPerGroup !== undefined && config.maxDigitsPerGroup !== null) {
    maxDigitsPerGroup = Math.max(1, Math.min(Math.max(1, charsPerGroup - 2), Number(config.maxDigitsPerGroup)));
    minDigitsPerGroup = isMixed && charsPerGroup >= 3 ? 1 : 0;
  } else if (mode === GENERATOR_MODE.MIXED || isMixed) {
    maxDigitsPerGroup = 1;
    minDigitsPerGroup = charsPerGroup >= 3 ? 1 : 0;
  }

  const slotPlans = planGroupDigitSlots({
    groupCount: safeGroupCount,
    charsPerGroup,
    isMixed,
    minDigitsPerGroup,
    maxDigitsPerGroup,
    specifiedDigitSlots: config.digitSlots,
    random,
  });

  const weights = buildWeights(profile.pool, config);
  let counts;
  if (slotPlans) {
    const totalDigitSlots = slotPlans.reduce((sum, set) => sum + (set ? set.size : 0), 0);
    const totalNonDigitSlots = safeGroupCount * charsPerGroup - totalDigitSlots;
    const digitCounts = allocateSubPoolQuotas(digitPool, totalDigitSlots, weights, random);
    const nonDigitCounts = allocateSubPoolQuotas(nonDigitPool, totalNonDigitSlots, weights, random);
    counts = new Map([...digitCounts, ...nonDigitCounts]);
  } else {
    counts = allocateSubPoolQuotas(profile.pool, safeGroupCount * charsPerGroup, weights, random);
  }

  const groups = [];
  const allChars = [];
  const recentDigits = [];
  let previousGroup = null;

  for (let i = 0; i < safeGroupCount; i++) {
    const slotSet = slotPlans ? slotPlans[i] : null;
    const group = buildGroupWithRetries({
      charsPerGroup,
      allowAdjacentDuplicate: profile.allowAdjacentDuplicate,
      slotSet,
      digitPool,
      nonDigitPool,
      allPool: profile.pool,
      counts,
      previousGroup,
      recentDigits,
      random,
    });

    groups.push(group);
    allChars.push(...group);
    previousGroup = group;

    for (const ch of group) {
      if (isDigitChar(ch)) {
        recentDigits.push(ch);
        if (recentDigits.length > 6) recentDigits.shift();
      }
    }
  }

  return { groups, allChars, totalChars: allChars.length };
}

/**
 * 批量生成多页报底数据（PDF / EPUB 导出共享）
 * @returns {string[][][]} 页 → 组 → 字符数组
 */
export function generateTelegramPages({
  pageCount,
  presetMode,
  charsPerGroup,
  maxDigitsPerGroup,
  groupCount,
  includeCallsignSuffix,
  pool,
  noAdjacentDup,
  digitSlots = null,
  onPageProgress,
}) {
  const totalPages = Math.max(0, Number(pageCount) || 0);
  const pages = [];

  for (let i = 0; i < totalPages; i++) {
    onPageProgress?.(i + 1, totalPages);
    const sample = presetMode === 'callsigns'
      ? generateStructuredRandomContent({
        mode: GENERATOR_MODE.CALLSIGNS,
        groupCount,
        includeCallsignSuffix,
      })
      : generateStructuredRandomContent({
        mode: GENERATOR_MODE.CUSTOM,
        pool,
        charsPerGroup,
        maxDigitsPerGroup: presetMode === 'mixed' ? maxDigitsPerGroup : null,
        digitSlots: presetMode === 'mixed' ? digitSlots : null,
        groupCount,
        allowAdjacentDuplicate: !noAdjacentDup,
        customProfile: true,
      });
    pages.push(sample?.groups || []);
  }

  return pages;
}

/** 生成带起止符的纯文本练习底稿 */
export function generatePracticeText(modeOrConfig) {
  let config;
  if (typeof modeOrConfig === 'string') {
    config = { mode: modeOrConfig, groupCount: 100 };
  } else if (modeOrConfig && typeof modeOrConfig === 'object') {
    config = { ...modeOrConfig, groupCount: modeOrConfig.groupCount || 100 };
  } else {
    config = { mode: GENERATOR_MODE.NUMBERS, groupCount: 100 };
  }
  const result = generateStructuredRandomContent(config);
  if (!result || !result.groups) return '';
  const text = result.groups.map((g) => g.join('')).join(' ');
  return `=== ${text} iii`;
}
