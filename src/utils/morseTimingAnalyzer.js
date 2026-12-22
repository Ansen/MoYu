import { MORSE_AUDIO_CONFIG, clampWpm } from '../config/morseAudio.js';
import { getCharMorseCode } from './morseCode.js';
import { buildMarkerAwareTokenQueue } from './morseExportPlan.js';

/**
 * 计算标准 WPM 下单个时间单元 (unit / dot) 的毫秒数
 * PARIS 标准: 1 WPM = 50 units / 分钟 => 1 unit = 60,000 / (50 * wpm) = 1200 / wpm ms
 */
export function calculateUnitDuration(wpm = MORSE_AUDIO_CONFIG.WPM.DEFAULT) {
  const safeWpm = clampWpm(Number(wpm) || MORSE_AUDIO_CONFIG.WPM.DEFAULT);
  return 1200 / safeWpm;
}

/**
 * 根据配置对象生成标准目标时间轴
 * @param {object} params
 * @param {string} [params.text=''] - 输入文本
 * @param {number} [params.wpm] - 发报速度 (WPM)
 * @param {string} [params.numberMode='long'] - 'long' | 'short5' | 'short10'
 * @param {boolean} [params.enableMarkers=false] - 是否启用起止符
 * @param {string} [params.prefixMarker=''] - 前缀起止符
 * @param {string} [params.suffixMarker=''] - 后缀起止符
 * @param {number} [params.startIndex=0] - 正文起始索引
 * @param {Array|null} [params.queue=null] - 播放器实时权威队列
 * @returns {object} { pulses: Array, gaps: Array, totalDuration: number, unitMs: number, tokens: Array }
 */
export function generateTargetTimeline(params) {
  const cfg = params && typeof params === 'object' ? params : {};
  const text = cfg.text || '';
  const configWpm = cfg.wpm !== undefined ? cfg.wpm : MORSE_AUDIO_CONFIG.WPM.DEFAULT;
  const configNumberMode = cfg.numberMode !== undefined ? cfg.numberMode : 'long';
  const enableMarkers = Boolean(cfg.enableMarkers);
  const prefixMarker = cfg.prefixMarker !== undefined ? String(cfg.prefixMarker || '') : '';
  const suffixMarker = cfg.suffixMarker !== undefined ? String(cfg.suffixMarker || '') : '';
  const startIndex = cfg.startIndex !== undefined ? Math.max(0, Number(cfg.startIndex) || 0) : 0;
  const queue = Array.isArray(cfg.queue) ? cfg.queue : null;

  const unitMs = calculateUnitDuration(configWpm);

  // 核心：若传入了播放器正在运行的 authoritative 队列 (queue)，
  // 直接以每个 Token 实际已锁定/已重调度的精确 timelineStartMs、timelineEndMs 与 unitMs 逐脉冲派生，
  // 彻底杜绝播放中动态改变发报速度 (WPM) 或数码模式时全篇重算导致的声画脱节与相位偏移！
  if (Array.isArray(queue) && queue.length > 0) {
    const pulses = [];
    const gaps = [];
    const tokenAnchorMap = {};
    let prefixStart = -1;
    let prefixEnd = -1;
    let currentTime = 0;

    for (let tIdx = 0; tIdx < queue.length; tIdx++) {
      const item = queue[tIdx];
      const tokenType = item.type || item.tokenType || (item.code === null ? 'word_gap' : 'body');
      const rawIndex = item.rawToken?.index !== undefined ? item.rawToken.index : item.rawIndex;
      const itemUnitMs = Number(item.unitMs) > 0 ? Number(item.unitMs) : unitMs;
      const tokenStartTime = item.timelineStartMs !== undefined ? Number(item.timelineStartMs) : currentTime;

      if (item.code === null) {
        const gapDuration = item.timelineDurationMs !== undefined
          ? Number(item.timelineDurationMs)
          : 4 * itemUnitMs;
        const gapEnd = item.timelineEndMs !== undefined
          ? Number(item.timelineEndMs)
          : tokenStartTime + gapDuration;
        gaps.push({
          start: tokenStartTime,
          end: gapEnd,
          duration: gapEnd - tokenStartTime,
          type: 'WORD_GAP',
          char: ' ',
          unitMs: itemUnitMs
        });
        currentTime = gapEnd;
        continue;
      }

      const code = item.code;
      let symTime = tokenStartTime;

      for (let cIdx = 0; cIdx < code.length; cIdx++) {
        const symbol = code[cIdx];
        const isDah = symbol === '-';
        const pulseDuration = isDah ? itemUnitMs * 3 : itemUnitMs;

        const pulse = {
          id: `p_${tIdx}_${cIdx}`,
          start: symTime,
          end: symTime + pulseDuration,
          duration: pulseDuration,
          type: isDah ? 'DASH' : 'DOT',
          char: item.char,
          tokenType,
          tokenIndex: rawIndex !== undefined ? rawIndex : -1,
          symbolIndex: cIdx,
          unitMs: itemUnitMs
        };

        if (tokenType === 'prefix') {
          if (prefixStart === -1) prefixStart = symTime;
          prefixEnd = symTime + pulseDuration;
        }

        pulses.push(pulse);
        symTime += pulseDuration;

        if (cIdx < code.length - 1) {
          gaps.push({
            start: symTime,
            end: symTime + itemUnitMs,
            duration: itemUnitMs,
            type: 'ELEMENT_GAP',
            char: item.char,
            unitMs: itemUnitMs
          });
          symTime += itemUnitMs;
        }
      }

      const tokenEndTime = item.timelineEndMs !== undefined
        ? Number(item.timelineEndMs)
        : symTime + 3 * itemUnitMs;
      const charGapDuration = Math.max(0, tokenEndTime - symTime);
      gaps.push({
        start: symTime,
        end: tokenEndTime,
        duration: charGapDuration,
        type: 'CHAR_GAP',
        char: item.char,
        unitMs: itemUnitMs
      });
      currentTime = tokenEndTime;

      if (tokenType === 'body' && rawIndex !== undefined) {
        tokenAnchorMap[rawIndex] = {
          start: Math.round(tokenStartTime),
          end: Math.round(tokenEndTime),
          duration: Math.round(tokenEndTime - tokenStartTime),
          char: item.char
        };
      }
    }

    return {
      pulses,
      gaps,
      totalDuration: currentTime,
      unitMs,
      wpm: configWpm,
      tokens: queue,
      tokenAnchorMap,
      prefixStart: prefixStart >= 0 ? prefixStart : 0,
      prefixEnd: prefixEnd >= 0 ? prefixEnd : 0
    };
  }

  // 1. 构建全序列 Tokens (严格对齐 audioPlayer._buildQueue 的排队顺序与索引)
  let prefixStart = -1;
  let prefixEnd = -1;
  const { normalizedQueue: playbackTokens } = buildMarkerAwareTokenQueue({
    text,
    numberMode: configNumberMode,
    enableMarkers,
    prefixMarker,
    suffixMarker,
    startIndex,
    dedupeMarkers: false,
    includeMarkerMeta: true
  });
  const pulses = [];
  const gaps = [];
  const tokenAnchorMap = {}; // rawIndex -> { start, end, char }
  let currentTime = 0;

  for (let tIdx = 0; tIdx < playbackTokens.length; tIdx++) {
    const token = playbackTokens[tIdx];
    const tokenStartTime = currentTime;

    if (token.code === null) {
      // 单词间隔: 4 units (前一个字符已留 3 units 字符间隙，3 + 4 = 7 units)
      const gapDuration = 4 * unitMs;
      gaps.push({
        start: currentTime,
        end: currentTime + gapDuration,
        duration: gapDuration,
        type: 'WORD_GAP',
        char: ' '
      });
      currentTime += gapDuration;
      continue;
    }

    // 字符内点划：动态匹配最新的 numberMode
    let code = token.code;
    if (/[0-9]/.test(token.char)) {
      const latestCode = getCharMorseCode(token.char, configNumberMode);
      if (latestCode) code = latestCode;
    }

    for (let cIdx = 0; cIdx < code.length; cIdx++) {
      const symbol = code[cIdx];
      const isDah = symbol === '-';
      const pulseDuration = isDah ? unitMs * 3 : unitMs;
      
      const pulse = {
        id: `p_${tIdx}_${cIdx}`,
        start: currentTime,
        end: currentTime + pulseDuration,
        duration: pulseDuration,
        type: isDah ? 'DASH' : 'DOT',
        char: token.char,
        tokenType: token.tokenType,
        tokenIndex: token.rawIndex !== undefined ? token.rawIndex : -1,
        symbolIndex: cIdx
      };

      if (token.tokenType === 'prefix') {
        if (prefixStart === -1) prefixStart = currentTime;
        prefixEnd = currentTime + pulseDuration;
      }

      pulses.push(pulse);
      currentTime += pulseDuration;

      // 字符内点划间隙 (Element Gap = 1 unit)
      if (cIdx < code.length - 1) {
        gaps.push({
          start: currentTime,
          end: currentTime + unitMs,
          duration: unitMs,
          type: 'ELEMENT_GAP',
          char: token.char
        });
        currentTime += unitMs;
      }
    }

    // 字符间间隔 (Char Gap = 3 units): 每一个字符发音完后无条件追加 3 units
    const charGapDuration = 3 * unitMs;
    gaps.push({
      start: currentTime,
      end: currentTime + charGapDuration,
      duration: charGapDuration,
      type: 'CHAR_GAP',
      char: token.char
    });
    currentTime += charGapDuration;

    // 记录正文 Token 权威时间锚点
    if (token.tokenType === 'body' && token.rawIndex !== undefined) {
      tokenAnchorMap[token.rawIndex] = {
        start: Math.round(tokenStartTime),
        end: Math.round(currentTime),
        duration: Math.round(currentTime - tokenStartTime),
        char: token.char
      };
    }
  }

  return {
    pulses,
    gaps,
    totalDuration: currentTime,
    unitMs,
    wpm: configWpm,
    tokens: playbackTokens,
    tokenAnchorMap,
    prefixStart: prefixStart >= 0 ? prefixStart : 0,
    prefixEnd: prefixEnd >= 0 ? prefixEnd : 0
  };
}

/**
 * 将用户原始按键事件 (Raw Key Events) 提取为脉冲序列与间隔序列
 * @param {Array<{ timestamp: number, state: 'DOWN'|'UP' }>} rawEvents
 * @param {number} sessionStartTime
 * @returns {{ pulses: Array, gaps: Array }}
 */
export function extractUserPulsesAndGaps(rawEvents = [], sessionStartTime = 0) {
  const pulses = [];
  const gaps = [];

  let currentDown = null;

  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    // 优先读取显式 relative time，次取 performance.now() 时间差
    const relTime = ev.time !== undefined 
      ? Number(ev.time) 
      : Math.max(0, (ev.timestamp || 0) - sessionStartTime);

    if (ev.state === 'DOWN') {
      if (currentDown === null) {
        // 如果此前已有脉冲结束，则生成一个 Gap
        if (pulses.length > 0) {
          const prevPulse = pulses[pulses.length - 1];
          const gapDuration = Math.max(0, relTime - prevPulse.end);
          gaps.push({
            start: prevPulse.end,
            end: relTime,
            duration: gapDuration
          });
        }
        currentDown = relTime;
      }
    } else if (ev.state === 'UP') {
      if (currentDown !== null) {
        // 优先采用高精度物理按键持续时长 (ev.duration)
        const pulseDuration = (ev.duration !== undefined && ev.duration > 0)
          ? Number(ev.duration)
          : Math.max(10, relTime - currentDown);
        
        pulses.push({
          start: currentDown,
          end: currentDown + pulseDuration,
          duration: pulseDuration
        });
        currentDown = null;
      }
    }
  }

  return { pulses, gaps };
}

/**
 * 核心分析算法：对比用户实际脉冲与目标时间轴
 * @param {object} params
 * @param {object} params.targetTimeline - generateTargetTimeline 产物
 * @param {Array} params.userEvents - 原始按键事件数组
 * @param {number} params.sessionStartTime - 会话起始时间戳
 * @returns {object} 完整分析报告
 */
export function analyzeSession(params) {
  const cfg = params && typeof params === 'object' ? params : {};
  const targetTimeline = cfg.targetTimeline || null;
  const userEvents = Array.isArray(cfg.userEvents) ? cfg.userEvents : [];
  const sessionStartTime = Number(cfg.sessionStartTime) || 0;

  const safeTimeline = targetTimeline || { unitMs: 60, pulses: [], gaps: [], totalDuration: 0 };
  const unitMs = Number(safeTimeline.unitMs) || 60;
  const targetPulses = Array.isArray(safeTimeline.pulses) ? safeTimeline.pulses : [];
  const { pulses: userPulses, gaps: userGaps } = extractUserPulsesAndGaps(userEvents, sessionStartTime);

  // 如果用户完全没有按键或目标为空，保证返回结构与正常路径字段完全对齐
  if (userPulses.length === 0 || targetPulses.length === 0) {
    return {
      totalTargetPulses: targetPulses.length,
      totalUserPulses: userPulses.length,
      matchedCount: 0,
      accuracyRate: 0,
      completionRate: 0,
      unitMs: Math.round(unitMs),
      avgDot: 0,
      avgDash: 0,
      avgElementGap: null,
      avgCharGap: null,
      dotDashRatio: 0,
      dotDeviation: 0,
      dashDeviation: 0,
      elementGapDeviation: 0,
      charGapDeviation: 0,
      timingConsistency: 0,
      overallScore: 0,
      grade: 'D',
      userPulses,
      userGaps,
      charStats: {},
      weakestChars: []
    };
  }

  // 1. 动态自适应基准目标视窗：以用户实际打键起止范围为基准，兼顾局部跟发与全篇练习
  const minUserTime = userPulses.reduce((min, p) => Math.min(min, p.start), Infinity);
  const maxUserTime = userPulses.reduce((max, p) => Math.max(max, p.end), 0);
  
  // 容差视窗：扩展约一个字符的人机反应容差窗口 (unitMs * 4)，确保精准收敛跟发区间且杜绝多计入前后未敲击的冗余脉冲
  const windowMargin = Math.max(300, Math.round(unitMs * 4));
  const inRangeTargets = targetPulses.filter(
    (tp) => tp.start >= Math.max(0, minUserTime - windowMargin) && tp.start <= maxUserTime + windowMargin
  );
  const baselineTargets = inRangeTargets.length >= 2 ? inRangeTargets : targetPulses;

  // 2. 点与划客观分类 (PARIS 标准：以 2 个 unitMs 为界，小于为点，大于等于为划，不猜意图)
  const dotDashThreshold = unitMs * 2;
  const userDots = [];
  const userDashes = [];

  userPulses.forEach((p) => {
    if (p.duration < dotDashThreshold) {
      userDots.push(p.duration);
    } else {
      userDashes.push(p.duration);
    }
  });

  const avgDot = userDots.length > 0 
    ? userDots.reduce((a, b) => a + b, 0) / userDots.length 
    : unitMs;

  const avgDash = userDashes.length > 0 
    ? userDashes.reduce((a, b) => a + b, 0) / userDashes.length 
    : unitMs * 3;

  const dotDashRatio = avgDot > 0 ? Number((avgDash / avgDot).toFixed(2)) : 0;

  // 3. 偏差计算 (百分比)
  const dotDeviation = Number((((avgDot - unitMs) / unitMs) * 100).toFixed(1));
  const dashDeviation = Number((((avgDash - unitMs * 3) / (unitMs * 3)) * 100).toFixed(1));

  // 4. 间隔分析
  const userElemGaps = [];
  const userCharGaps = [];

  userGaps.forEach((g) => {
    if (g.duration < unitMs * 2) {
      userElemGaps.push(g.duration);
    } else if (g.duration < unitMs * 5) {
      userCharGaps.push(g.duration);
    }
  });

  const avgElemGap = userElemGaps.length > 0 
    ? userElemGaps.reduce((a, b) => a + b, 0) / userElemGaps.length 
    : unitMs;
  const elementGapDeviation = Number((((avgElemGap - unitMs) / unitMs) * 100).toFixed(1));

  const avgCharGap = userCharGaps.length > 0 
    ? userCharGaps.reduce((a, b) => a + b, 0) / userCharGaps.length 
    : unitMs * 3;
  const charGapDeviation = Number((((avgCharGap - unitMs * 3) / (unitMs * 3)) * 100).toFixed(1));

  // 5. 节奏稳定性 (Timing Consistency)
  let consistency = 100;
  if (userDots.length >= 2) {
    const variance = userDots.reduce((sum, d) => sum + Math.pow(d - avgDot, 2), 0) / userDots.length;
    const stdDev = Math.sqrt(variance);
    const cv = stdDev / avgDot;
    consistency = Math.max(30, Math.min(100, Math.round(100 - cv * 80)));
  }

  // 6. 逐脉冲点划客观识别与时间容差匹配 (不猜意图，纯靠按键时长判定点划)
  let matchedCount = 0;
  const matchedTargetIndices = new Set();
  const timeToleranceMs = Math.max(300, unitMs * 3.5); // 允许合理的人机按键延迟
  const EPS = 1e-9;

  // 检测 baselineTargets 是否按 start 单调非减有序；若无序则构造排序索引，确保 O(U * (log T + W))
  let isTargetsSorted = true;
  for (let k = 1; k < baselineTargets.length; k++) {
    if (baselineTargets[k].start < baselineTargets[k - 1].start) {
      isTargetsSorted = false;
      break;
    }
  }
  const sortedOrder = isTargetsSorted
    ? null
    : Array.from({ length: baselineTargets.length }, (_, idx) => idx).sort((a, b) => {
        const diff = baselineTargets[a].start - baselineTargets[b].start;
        return diff !== 0 ? diff : a - b;
      });
  const targetCount = baselineTargets.length;

  const lowerBound = (minStart) => {
    let lo = 0;
    let hi = targetCount;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const start = isTargetsSorted ? baselineTargets[mid].start : baselineTargets[sortedOrder[mid]].start;
      if (start < minStart) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  for (let i = 0; i < userPulses.length; i++) {
    const up = userPulses[i];
    // 简简单单通过按下时间判定是点还是划：小于 2 个单元为点，大于等于为划
    const userSymbol = up.duration < dotDashThreshold ? 'DOT' : 'DASH';

    // 在时间窗口 [up.start - timeToleranceMs, up.start + timeToleranceMs] 内二分定位并寻找最近且符号一致的目标脉冲
    let bestMatchIdx = -1;
    let minTimeDiff = Infinity;
    const minStart = up.start - timeToleranceMs - EPS;
    const maxStart = up.start + timeToleranceMs + EPS;

    for (let pos = lowerBound(minStart); pos < targetCount; pos++) {
      const j = isTargetsSorted ? pos : sortedOrder[pos];
      const tp = baselineTargets[j];
      if (tp.start > maxStart) break;
      if (matchedTargetIndices.has(j)) continue;
      const diff = Math.abs(up.start - tp.start);
      if (
        diff <= timeToleranceMs &&
        tp.type === userSymbol &&
        (diff < minTimeDiff || (diff === minTimeDiff && (bestMatchIdx === -1 || j < bestMatchIdx)))
      ) {
        minTimeDiff = diff;
        bestMatchIdx = j;
      }
    }

    if (bestMatchIdx !== -1) {
      matchedCount++;
      matchedTargetIndices.add(bestMatchIdx);
    }
  }

  // 识别准确率 (基于实际敲键数量与有效目标脉冲)
  const compareBase = Math.max(1, Math.min(userPulses.length, baselineTargets.length));
  const accuracyRate = Math.min(100, Math.round((matchedCount / compareBase) * 100));

  // 7. 点划比得分 (标准 3.0，允许 2.2 ~ 3.8 宽容区间)
  const ratioDiff = Math.abs(dotDashRatio - 3.0);
  const ratioScore = Math.max(0, Math.min(100, Math.round(100 - ratioDiff * 25)));

  // 8. 数量匹配得分 (对比用户按键与对应区间的目标脉冲数)
  const countDiffRatio = Math.abs(userPulses.length - baselineTargets.length) / Math.max(1, baselineTargets.length);
  const countScore = Math.max(0, Math.min(100, Math.round((1 - Math.min(1, countDiffRatio)) * 100)));

  // 9. 综合得分 (以点划识别准确率为核心驱动)
  const overallScore = Math.round(
    accuracyRate * 0.40 +
    countScore * 0.20 +
    ratioScore * 0.20 +
    consistency * 0.20
  );

  let grade = 'D';
  if (overallScore >= 88) grade = 'S';
  else if (overallScore >= 78) grade = 'A';
  else if (overallScore >= 68) grade = 'B';
  else if (overallScore >= 55) grade = 'C';

  // 10. 字符级命中与失误归因分析 (Character-level Attribution)
  const tokenGroups = new Map();
  for (let j = 0; j < baselineTargets.length; j++) {
    const tp = baselineTargets[j];
    if (!tp.char || tp.char === ' ') continue;
    const key = (tp.tokenIndex !== undefined && tp.tokenIndex !== -1)
      ? ('token_' + tp.tokenIndex)
      : (tp.id ? tp.id.split('_').slice(0, 2).join('_') : ('p_' + j));

    if (!tokenGroups.has(key)) {
      tokenGroups.set(key, {
        char: String(tp.char).toUpperCase(),
        totalPulses: 0,
        matchedPulses: 0
      });
    }
    const grp = tokenGroups.get(key);
    grp.totalPulses++;
    if (matchedTargetIndices.has(j)) {
      grp.matchedPulses++;
    }
  }

  const charStats = {};
  for (const grp of tokenGroups.values()) {
    const ch = grp.char;
    if (!charStats[ch]) {
      charStats[ch] = { char: ch, total: 0, correct: 0, errors: 0, errorRate: 0 };
    }
    charStats[ch].total++;
    if (grp.matchedPulses === grp.totalPulses && grp.totalPulses > 0) {
      charStats[ch].correct++;
    } else {
      charStats[ch].errors++;
    }
  }

  for (const ch in charStats) {
    const item = charStats[ch];
    item.errorRate = item.total > 0 ? Number((item.errors / item.total).toFixed(2)) : 0;
  }

  const weakestChars = Object.values(charStats)
    .filter(item => item.errors > 0)
    .sort((a, b) => b.errorRate - a.errorRate || b.errors - a.errors)
    .map(item => item.char);

  return {
    totalTargetPulses: baselineTargets.length,
    totalUserPulses: userPulses.length,
    matchedCount,
    accuracyRate,
    completionRate: Math.min(100, Math.round((userPulses.length / baselineTargets.length) * 100)),
    unitMs: Math.round(unitMs),
    avgDot: Math.round(avgDot),
    avgDash: Math.round(avgDash),
    avgElementGap: userElemGaps.length > 0 ? Math.round(avgElemGap) : null,
    avgCharGap: userCharGaps.length > 0 ? Math.round(avgCharGap) : null,
    dotDashRatio,
    dotDeviation,
    dashDeviation,
    elementGapDeviation,
    charGapDeviation,
    timingConsistency: consistency,
    overallScore,
    grade,
    userPulses,
    userGaps,
    charStats,
    weakestChars
  };
}
