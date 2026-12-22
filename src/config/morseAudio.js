/**
 * Morse 音频相关配置集中入口（SSOT）。
 *
 * 所有页面（设置页、阅读器、批量导出、生成器、音频引擎）统一从这里派生
 * 速度 / 频率 / 字号的可调范围与默认值，禁止在组件内再硬编码。
 */
export const MORSE_AUDIO_CONFIG = {
    // 播放速度，单位 WPM。
    WPM: { MIN: 5, MAX: 60, DEFAULT: 20, STEP: 1 },

    // 侧音频率，单位 Hz。默认 400Hz：低频侧音听感更舒适。
    FREQUENCY: { MIN: 100, MAX: 1500, DEFAULT: 400, STEP: 10 },

    // 阅读器字号，单位 px。
    FONT_SIZE: { MIN: 10, MAX: 120, DEFAULT: 24, STEP: 1 },

    // 用户可调音量，单位百分比。
    VOLUME: { MIN: 0, MAX: 100, DEFAULT: 100, STEP: 5 },

    // 底层侧音输出参数。TONE_VOLUME 是固定基础振幅，最终输出还会乘以用户音量百分比。
    OUTPUT: { TONE_VOLUME: 1 },
}

/**
 * 将任意输入限制到指定 range 内；非法输入回退到 DEFAULT（或 MIN）。
 */
export function clampMorseAudioValue(value, range) {
    const fallback = range.DEFAULT ?? range.MIN
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return fallback
    return Math.max(range.MIN, Math.min(range.MAX, numeric))
}

export const clampWpm = (value) => clampMorseAudioValue(value, MORSE_AUDIO_CONFIG.WPM)
export const clampFreq = (value) => clampMorseAudioValue(value, MORSE_AUDIO_CONFIG.FREQUENCY)
export const clampFontSize = (value) => clampMorseAudioValue(value, MORSE_AUDIO_CONFIG.FONT_SIZE)

export default MORSE_AUDIO_CONFIG
