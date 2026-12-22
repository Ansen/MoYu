import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';
import { MORSE_AUDIO_CONFIG } from '../config/morseAudio.js';
import { buildMorseExportPlan } from '../utils/morseExportPlan.js';
import { isTauriRuntime, sanitizeFilename } from '../utils/runtime.js';

export { buildMorseExportPlan };

/**
 * 根据 Token 队列与时间轴生成同名同步歌词 (.lrc) 文本
 * @param {Array<object>} queue 带 timelineStartMs 的 Token 队列
 * @param {string} title 标题
 * @returns {string} LRC 歌词字符串
 */
export function generateMorseLrc(queue = [], title = 'MoYu CW Practice') {
  const lines = [
    `[ti:${title}]`,
    '[ar:MoYu CW Player]',
    '[al:Morse Code Audio Practice]',
    '[by:MoYu]',
    ''
  ];

  let currentLineText = '';
  let lineStartMs = -1;
  let wordCountInLine = 0;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (item.code === null) {
      if (currentLineText.trim().length > 0) {
        wordCountInLine++;
        // 每 5 组或遇到换行/显著停顿时换行
        if (wordCountInLine >= 5 || item.isParagraphBreak) {
          lines.push(formatLrcLine(Math.max(0, lineStartMs), currentLineText.trim()));
          currentLineText = '';
          wordCountInLine = 0;
          lineStartMs = -1;
        } else {
          currentLineText += ' ';
        }
      }
    } else {
      if (lineStartMs === -1) {
        lineStartMs = item.timelineStartMs !== undefined ? item.timelineStartMs : 0;
      }
      currentLineText += (item.char || '');
    }
  }

  if (currentLineText.trim().length > 0) {
    lines.push(formatLrcLine(Math.max(0, lineStartMs), currentLineText.trim()));
  }

  return lines.join('\n');
}

/** 格式化单行 LRC 时间戳 [mm:ss.xx] */
function formatLrcLine(ms, text) {
  const totalCentis = Math.floor(Math.max(0, ms) / 10);
  const cs = String(totalCentis % 100).padStart(2, '0');
  const totalSec = Math.floor(totalCentis / 100);
  const ss = String(totalSec % 60).padStart(2, '0');
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  return `[${mm}:${ss}.${cs}]${text}`;
}

async function writeCompanionLrcFile(
  audioFilePath,
  normalizedQueue,
  title,
  authorizedSourcePath = null
) {
  try {
    const lrcContent = generateMorseLrc(normalizedQueue, title);
    const lrcPath = String(audioFilePath).replace(/\.(wav|mp3)$/i, '') + '.lrc';
    const payload = { path: lrcPath, content: lrcContent };
    if (authorizedSourcePath) {
      payload.authorizedSourcePath = authorizedSourcePath;
    }
    try {
      await invoke('save_companion_text', payload);
    } catch (invokeErr) {
      try {
        const lrcBytes = new TextEncoder().encode(lrcContent);
        await writeFile(lrcPath, lrcBytes);
      } catch (fallbackErr) {
        console.warn(
          'Failed to export accompanying .lrc file:',
          invokeErr,
          '(fallback failed:',
          fallbackErr,
          ')'
        );
      }
    }
  } catch (lrcErr) {
    console.warn('Failed to export accompanying .lrc file:', lrcErr);
  }
}

/** 离线流式渲染电报音频并导出为 WAV（及同名 LRC 歌词） */
export async function exportMorseAudio({
  text = '',
  wpm = MORSE_AUDIO_CONFIG.WPM.DEFAULT,
  freq = MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT,
  numberMode = 'long',
  enableMarkers = false,
  prefixMarker = '',
  suffixMarker = '',
  title = 'Telegram',
  includeLrc = true,
  onProgress = null,
  targetFilePath = null,
  authorizedSourcePath = null
}) {
  const {
    normalizedQueue,
    pulses,
    safeFreq,
    sampleRate,
    totalDurationSec
  } = buildMorseExportPlan({
    text,
    wpm,
    freq,
    numberMode,
    enableMarkers,
    prefixMarker,
    suffixMarker
  });

  let filePath = targetFilePath;
  if (!filePath) {
    filePath = await save({
      filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
      defaultPath: `${sanitizeFilename(title)}.wav`
    });
  }

  if (!filePath) return false;

  if (!/\.wav$/i.test(String(filePath))) {
    filePath = `${filePath}.wav`;
  }

  onProgress?.({ percent: 15, text: '正在初始化离线音频合成引擎...' });

  if (!isTauriRuntime()) {
    throw new Error('WAV audio export requires the desktop Tauri runtime');
  }

  onProgress?.({ percent: 40, text: '正在原生流式合成 16-bit PCM WAV 音频...' });

  // 桌面端使用 Rust 流式写盘，恒定内存且支持伴随文件写入
  const wavPayload = {
    path: filePath,
    pulses,
    freq: safeFreq,
    sampleRate,
    totalDurationMs: totalDurationSec * 1000
  };
  if (authorizedSourcePath) {
    wavPayload.authorizedSourcePath = authorizedSourcePath;
  }
  await invoke('export_morse_wav', wavPayload);

  if (includeLrc) {
    await writeCompanionLrcFile(filePath, normalizedQueue, title, authorizedSourcePath);
  }

  onProgress?.({ percent: 100, text: '导出完成！' });

  return true;
}

/** 离线流式合成并导出单声道 MP3 音频文件（及可选同名 .lrc 歌词） */
export async function exportMorseMp3File({
  text = '',
  wpm = MORSE_AUDIO_CONFIG.WPM.DEFAULT,
  freq = MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT,
  numberMode = 'long',
  enableMarkers = false,
  prefixMarker = '',
  suffixMarker = '',
  title = 'Telegram',
  includeLrc = true,
  bitrateKbps = 96,
  onProgress = null,
  targetFilePath,
  authorizedSourcePath = null
}) {
  if (!targetFilePath) {
    throw new Error('targetFilePath is required for MP3 export');
  }

  const {
    normalizedQueue,
    pulses,
    safeFreq,
    sampleRate,
    totalDurationSec
  } = buildMorseExportPlan({
    text,
    wpm,
    freq,
    numberMode,
    enableMarkers,
    prefixMarker,
    suffixMarker
  });

  let filePath = String(targetFilePath);
  if (!/\.mp3$/i.test(filePath)) {
    filePath = `${filePath}.mp3`;
  }

  if (!isTauriRuntime()) {
    throw new Error('MP3 batch export requires the desktop Tauri runtime');
  }

  onProgress?.({ percent: 40, text: `正在编码 MP3: ${title}` });

  const mp3Payload = {
    path: filePath,
    pulses,
    freq: safeFreq,
    sampleRate,
    totalDurationMs: totalDurationSec * 1000,
    bitrateKbps: Number(bitrateKbps) || 96
  };
  if (authorizedSourcePath) {
    mp3Payload.authorizedSourcePath = authorizedSourcePath;
  }
  const mp3Promise = invoke('export_morse_mp3', mp3Payload);

  if (includeLrc) {
    await Promise.all([
      mp3Promise,
      writeCompanionLrcFile(filePath, normalizedQueue, title, authorizedSourcePath)
    ]);
  } else {
    await mp3Promise;
  }

  onProgress?.({ percent: 100, text: '导出完成！' });

  return true;
}
