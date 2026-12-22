import { MORSE_AUDIO_CONFIG, clampFreq, clampWpm } from '../config/morseAudio.js';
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
 * 构建带前后缀标记的规范化 Morse token 队列（音频导出与跟发时间轴共享）
 * @param {object} params
 * @returns {{ bodyTokens: Array<object>, normalizedQueue: Array<object> }}
 */
export function buildMarkerAwareTokenQueue({
  text = '',
  numberMode = 'long',
  enableMarkers = false,
  prefixMarker = '',
  suffixMarker = '',
  startIndex = 0,
  dedupeMarkers = false,
  includeMarkerMeta = false
} = {}) {
  const safeText = text || '';
  const bodyTokens = textToMorseTokens(safeText, numberMode);
  const queue = [];

  const trimmedPrefix = enableMarkers && prefixMarker ? String(prefixMarker).trim() : '';
  const shouldAddPrefix = startIndex === 0
    && Boolean(trimmedPrefix)
    && (!dedupeMarkers || !startsWithMarker(safeText, trimmedPrefix));

  if (shouldAddPrefix) {
    const pTokens = textToMorseTokens(trimmedPrefix, numberMode);
    for (const tok of pTokens) {
      queue.push(includeMarkerMeta
        ? { ...tok, tokenType: 'prefix', markerText: trimmedPrefix }
        : { ...tok, type: 'prefix' });
    }
    if (pTokens.length > 0 || includeMarkerMeta) {
      queue.push(includeMarkerMeta
        ? { char: ' ', code: null, tokenType: 'prefix_gap' }
        : { char: ' ', code: null });
    }
  }

  for (const tok of bodyTokens) {
    if (startIndex > 0 && tok.index < startIndex) continue;
    queue.push(includeMarkerMeta
      ? { ...tok, tokenType: 'body', rawIndex: tok.index }
      : { ...tok, type: 'body' });
  }

  const trimmedSuffix = enableMarkers && suffixMarker ? String(suffixMarker).trim() : '';
  const shouldAddSuffix = Boolean(trimmedSuffix)
    && (!dedupeMarkers || !endsWithMarker(safeText, trimmedSuffix));

  if (shouldAddSuffix) {
    const sTokens = textToMorseTokens(trimmedSuffix, numberMode);
    if (sTokens.length > 0 || includeMarkerMeta) {
      queue.push(includeMarkerMeta
        ? { char: ' ', code: null, tokenType: 'suffix_gap' }
        : { char: ' ', code: null });
      for (const tok of sTokens) {
        queue.push(includeMarkerMeta
          ? { ...tok, tokenType: 'suffix', markerText: trimmedSuffix }
          : { ...tok, type: 'suffix' });
      }
    }
  }

  return {
    bodyTokens,
    normalizedQueue: normalizeMorseTokenGaps(queue)
  };
}

/**
 * 构建离线音频导出时间轴与脉冲序列（WAV / MP3 / LRC 共享）
 * @param {object} params
 * @returns {{ normalizedQueue: Array<object>, pulses: Array<{ start_ms: number, duration_ms: number }>, safeWpm: number, safeFreq: number, sampleRate: number, totalDurationSec: number }}
 */
export function buildMorseExportPlan({
  text = '',
  wpm = MORSE_AUDIO_CONFIG.WPM.DEFAULT,
  freq = MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT,
  numberMode = 'long',
  enableMarkers = false,
  prefixMarker = '',
  suffixMarker = ''
}) {
  if (!text || !text.trim()) {
    throw new Error('No content to export');
  }

  const { bodyTokens, normalizedQueue } = buildMarkerAwareTokenQueue({
    text,
    numberMode,
    enableMarkers,
    prefixMarker,
    suffixMarker,
    dedupeMarkers: true,
    includeMarkerMeta: false
  });
  if (bodyTokens.length === 0 || normalizedQueue.length === 0) {
    throw new Error('Parsed token queue is empty');
  }

  const safeWpm = clampWpm(Number(wpm) || MORSE_AUDIO_CONFIG.WPM.DEFAULT);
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

  const safeFreq = clampFreq(Number(freq) || MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT);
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
