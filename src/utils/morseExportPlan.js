import { textToMorseTokens, normalizeMorseTokenGaps, getCharMorseCode } from './morseCode.js';

function startsWithMarker(text, marker) {
  const trimmedText = text.trim();
  const trimmedMarker = marker.trim();
  if (!trimmedText || !trimmedMarker) return false;
  const upperText = trimmedText.toUpperCase();
  const upperMarker = trimmedMarker.toUpperCase();
  if (!upperText.startsWith(upperMarker)) return false;
  const nextChar = upperText.slice(upperMarker.length, upperMarker.length + 1);
  return nextChar === '' || /\s/.test(nextChar);
}

function endsWithMarker(text, marker) {
  const trimmedText = text.trim();
  const trimmedMarker = marker.trim();
  if (!trimmedText || !trimmedMarker) return false;
  const upperText = trimmedText.toUpperCase();
  const upperMarker = trimmedMarker.toUpperCase();
  if (!upperText.endsWith(upperMarker)) return false;
  const prevIdx = upperText.length - upperMarker.length - 1;
  return prevIdx < 0 || /\s/.test(upperText[prevIdx]);
}

/**
 * 构建离线音频导出时间轴与脉冲序列（WAV / MP3 / LRC 共享）
 * @param {object} params
 * @returns {{ normalizedQueue: Array<object>, pulses: Array<{ start_ms: number, duration_ms: number }>, safeWpm: number, safeFreq: number, sampleRate: number, totalDurationSec: number }}
 */
export function buildMorseExportPlan({
  text = '',
  wpm = 20,
  freq = 400,
  numberMode = 'long',
  enableMarkers = false,
  prefixMarker = '',
  suffixMarker = ''
}) {
  if (!text || !text.trim()) {
    throw new Error('No content to export');
  }

  const bodyTokens = textToMorseTokens(text, numberMode);
  if (bodyTokens.length === 0) {
    throw new Error('Parsed token queue is empty');
  }

  const queue = [];
  if (enableMarkers && prefixMarker && prefixMarker.trim() && !startsWithMarker(text, prefixMarker)) {
    const pTokens = textToMorseTokens(prefixMarker.trim(), numberMode);
    for (const tok of pTokens) {
      queue.push({ ...tok, type: 'prefix' });
    }
    if (pTokens.length > 0) {
      queue.push({ char: ' ', code: null });
    }
  }

  for (const tok of bodyTokens) {
    queue.push({ ...tok, type: 'body' });
  }

  if (enableMarkers && suffixMarker && suffixMarker.trim() && !endsWithMarker(text, suffixMarker)) {
    const sTokens = textToMorseTokens(suffixMarker.trim(), numberMode);
    if (sTokens.length > 0) {
      queue.push({ char: ' ', code: null });
      for (const tok of sTokens) {
        queue.push({ ...tok, type: 'suffix' });
      }
    }
  }

  const normalizedQueue = normalizeMorseTokenGaps(queue);
  if (normalizedQueue.length === 0) {
    throw new Error('Parsed token queue is empty');
  }

  const safeWpm = Math.max(5, Math.min(60, Number(wpm) || 20));
  const dotMs = 1200 / safeWpm;
  let offsetMs = 0;

  for (let i = 0; i < normalizedQueue.length; i++) {
    const item = normalizedQueue[i];
    item.timelineStartMs = offsetMs;
    item.unitMs = dotMs;

    if (item.code === null) {
      const dur = 4 * dotMs;
      item.timelineDurationMs = dur;
      offsetMs += dur;
    } else {
      let code = item.code;
      if (/[0-9]/.test(item.char)) {
        const c = getCharMorseCode(item.char, numberMode);
        if (c) code = c;
      }
      item.code = code;
      let dur = 0;
      const symbols = code.split('');
      for (let s = 0; s < symbols.length; s++) {
        dur += symbols[s] === '-' ? 3 * dotMs : 1 * dotMs;
        if (s < symbols.length - 1) dur += 1 * dotMs;
      }
      dur += 3 * dotMs;
      item.timelineDurationMs = dur;
      offsetMs += dur;
    }
    item.timelineEndMs = offsetMs;
  }

  const safeFreq = Math.max(100, Math.min(1500, Number(freq) || 400));
  const totalDurationSec = (offsetMs / 1000) + 0.5;
  const sampleRate = totalDurationSec > 300 ? 22050 : 44100;

  const pulses = [];
  for (let i = 0; i < normalizedQueue.length; i++) {
    const item = normalizedQueue[i];
    if (!item.code) continue;

    let symTimeMs = item.timelineStartMs;
    const symbols = item.code.split('');
    for (let s = 0; s < symbols.length; s++) {
      const isDah = symbols[s] === '-';
      const pulseDurationMs = isDah ? 3 * dotMs : 1 * dotMs;
      pulses.push({
        start_ms: symTimeMs,
        duration_ms: pulseDurationMs
      });
      symTimeMs += pulseDurationMs + dotMs;
    }
  }

  return {
    normalizedQueue,
    pulses,
    safeWpm,
    safeFreq,
    sampleRate,
    totalDurationSec
  };
}
