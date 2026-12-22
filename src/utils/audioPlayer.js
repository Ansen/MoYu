import { MORSE_AUDIO_CONFIG } from '../config/morseAudio.js';
import { textToMorseTokens, getCharMorseCode, normalizeMorseTokenGaps } from './morseCode.js';

const TONE_VOLUME = MORSE_AUDIO_CONFIG.OUTPUT.TONE_VOLUME;
const TONE_FADE_SECONDS = 0.002;
const LOOKAHEAD_INTERVAL_MS = 25; // 25ms 调度器轮询间隔
const SCHEDULE_AHEAD_TIME_SEC = 0.15; // 150ms 充裕且低延迟的前瞻调度窗口 (消除参数热切换滞后)

/**
 * 统一标准状态枚举 (SSOT)
 */
export const AUDIO_STATE = {
  IDLE: 'idle',           // 空闲就绪
  PLAYING: 'playing',     // 正在发声调度
  PAUSED: 'paused',       // 暂停中（保留游标与上下文）
  STOPPED: 'stopped',     // 主动停止或自然播完
  ERROR: 'error'          // 异常
};

/**
 * 桌面端企业级高精度摩尔斯发音中枢 (MorseAudioCore)
 * 采用与小程序完全对齐的工业级标准架构：
 * 1. 单振荡器常开 + 门控 Gain 包络 (VCA Architecture)：
 *    - 全局常驻单例振荡器 (Persistent Oscillator)，无需反复创建销毁，从物理层面杜绝拓扑重组与首划被吞
 *    - 纯门控增益调制 (Gain Envelope Switching)，0 内存分配，0 垃圾回收卡顿
 * 2. W3C 双时钟前瞻调度 (Lookahead Scheduler)：
 *    - 硬件时钟 (AudioContext.currentTime)：微秒级高精度控制发声时间点与淡入淡出包络
 *    - 调度器时钟 (setInterval 25ms)：前瞻 150ms 批量向硬件管道提交音符，吸收短时抖动；超时后顺延，避免压缩间隔
 * 3. 统一音频生命周期停音管理 (_stopPlaybackEngine)：3ms setTargetAtTime 指数软淡出消爆音
 * 4. 串行互斥锁 (_runCommand)：杜绝并发连击导致的异步时序踩踏
 * 5. 单一真实状态源 (SSOT) 与事件总线：通过 subscribe 广播状态，解耦 UI
 */
class DesktopAudioPlayer {
  constructor() {
    this.audioContext = null;
    this.masterGain = null;
    this.osc = null;
    this.oscGain = null;
    this.customWave = null;

    this.volume = MORSE_AUDIO_CONFIG.VOLUME.DEFAULT;
    this.timerId = null;
    this.isReady = false;
    this._readyPromise = null;
    this._scheduleEpoch = 0; // 调度代数版本号，用于精准作废过期的未发声高亮回调
    this._timelineVersion = 0; // 时间轴结构版本号，仅队列构建或重算偏移时递增
    this._scheduledStartIdx = 0; // 当前音频调度起点索引，用于 getPlaybackProgress 游标边界
    this._progressCursor = 0; // 进度查询游标，避免高频 60FPS 从 queue[0] 线性全扫

    this.playbackConfig = {
      wpm: 20,
      freq: 700,
      numberMode: 'long',
      useHarmonics: false
    };

    // 单一状态源（通过 state getter/setter 保持对外属性兼容）
    this.playbackState = {
      state: AUDIO_STATE.IDLE,
      isPlaying: false,
      isPaused: false,
      stopRequested: false,
      activeMarker: null
    };

    // 当前播放会话持久化上下文 (Session Context)
    this.session = {
      text: '',
      options: {},
      startIndex: 0
    };

    // 调度队列与游标
    this.queue = [];
    this.queueIndex = 0;
    this.nextNoteTime = 0;
    this.callbacks = {};

    // 状态订阅者集合
    this.listeners = new Set();

    // 串行命令互斥锁队列
    this._commandQueue = Promise.resolve();
  }

  get state() {
    return this.playbackState.state;
  }

  set state(nextState) {
    this.playbackState.state = nextState;
  }

  /**
   * 串行命令执行器 (Mutex)
   * 保证 play/pause/resume/seek/stop 严格排队，防止并发连击竞争，并具备异常与超时自愈熔断机制
   */
  _runCommand(cmdFn) {
    const run = async () => {
      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Audio command timeout')), 5000);
      });
      try {
        return await Promise.race([cmdFn(), timeoutPromise]);
      } catch (err) {
        console.error('[MorseAudioCore] Command error:', err);
        this._commandQueue = Promise.resolve(); // 异常或超时立即解锁命令队列，确保后续指令永不死锁
        this._transitionTo(AUDIO_STATE.ERROR, { error: err });
        throw err;
      } finally {
        clearTimeout(timer);
      }
    };
    const next = this._commandQueue.then(run);
    this._commandQueue = next.catch(() => {});
    return next;
  }

  /**
   * 统一状态机跃迁与事件广播 (SSOT)
   */
  _transitionTo(nextState, extra = {}) {
    this.playbackState.state = nextState;
    this.playbackState.isPlaying = (nextState === AUDIO_STATE.PLAYING || nextState === AUDIO_STATE.PAUSED);
    this.playbackState.isPaused = (nextState === AUDIO_STATE.PAUSED);

    if (nextState === AUDIO_STATE.STOPPED || nextState === AUDIO_STATE.IDLE) {
      this.playbackState.isPlaying = false;
      this.playbackState.isPaused = false;
      this.playbackState.stopRequested = true;
      this.playbackState.activeMarker = null;
    } else if (nextState === AUDIO_STATE.PLAYING) {
      this.playbackState.stopRequested = false;
    }

    if (extra.activeMarker !== undefined) {
      this.playbackState.activeMarker = extra.activeMarker;
    }

    this._emitStateChange(extra);
  }

  /**
   * 订阅状态变更 (供 React Hook 或外部组件单向绑定)
   */
  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this.listeners.add(listener);
    try {
      listener(this.getSnapshot());
    } catch (e) {
      console.error('[MorseAudioCore] Initial subscriber notification error:', e);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot() {
    return {
      state: this.state,
      isPlaying: this.playbackState.isPlaying,
      isPaused: this.playbackState.isPaused,
      activeMarker: this.playbackState.activeMarker,
      timelineVersion: this._timelineVersion,
      volume: this.volume,
      config: { ...this.playbackConfig },
      session: { ...this.session }
    };
  }

  _emitStateChange(extra = {}) {
    const snapshot = { ...this.getSnapshot(), ...extra };
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('[MorseAudioCore] Error in listener:', err);
      }
    }
  }

  /**
   * 初始化常驻单振荡器与音频管道图 (Persistent Oscillator & VCA Gate)
   */
  async ensureContext() {
    if (!this.audioContext) {
      const AudioCtx = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
      if (AudioCtx) {
        this.audioContext = new AudioCtx();

        // 1. 主音量节点
        this.masterGain = this.audioContext.createGain();
        this.masterGain.connect(this.audioContext.destination);
        this.setOutputVolume(this.volume);

        // 2. 单例常开振荡器与门控节点 (与小程序完全一致的 VCA 架构)
        this.osc = this.audioContext.createOscillator();
        this.oscGain = this.audioContext.createGain();

        this._applyWaveformAndFrequency();

        // 初始门控完全静音
        this.oscGain.gain.setValueAtTime(0, this.audioContext.currentTime);
        this.osc.connect(this.oscGain);
        this.oscGain.connect(this.masterGain);

        // 振荡器常驻常开运行，杜绝反复起停导致的物理切波与丢划
        if (typeof this.osc.start === 'function') {
          this.osc.start(0);
        }

        // 硬件状态监听与自愈
        this.audioContext.onstatechange = () => {
          if (this.audioContext.state === 'suspended') {
            this.isReady = false;
            if (this.state === AUDIO_STATE.PLAYING) {
              this.pause();
            }
          }
        };
      }
    }

    if (this.audioContext && this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch {
        // Ignored
      }
    }

    return this.audioContext;
  }

  _applyWaveformAndFrequency() {
    if (!this.osc || !this.audioContext) return;
    const now = this.audioContext.currentTime;

    if (this.playbackConfig.useHarmonics) {
      if (!this.customWave) {
        const real = new Float32Array([0, 1, 0.1, 0.05, 0]);
        const imag = new Float32Array([0, 0, 0, 0, 0]);
        this.customWave = this.audioContext.createPeriodicWave(real, imag);
      }
      this.osc.setPeriodicWave(this.customWave);
    } else {
      this.osc.type = 'sine';
    }

    try {
      this.osc.frequency.setValueAtTime(this.playbackConfig.freq, now);
    } catch {}
  }

  /**
   * 确保音频上下文与系统音频硬件物理链路就绪稳态 (防吞首划核心)
   */
  async ensureReady() {
    if (this.isReady && this.audioContext && this.audioContext.state === 'running') {
      return;
    }
    if (this._readyPromise) return this._readyPromise;

    this._readyPromise = (async () => {
      try {
        await this.ensureContext();
        if (this.audioContext && this.audioContext.state === 'suspended') {
          await this.audioContext.resume();
        }

        // 播放微小 Buffer 促使操作系统 (WASAPI) 完成音频环形缓冲区建立与驱动握手
        if (this.audioContext) {
          try {
            const buf = this.audioContext.createBuffer(1, 256, this.audioContext.sampleRate || 44100);
            const src = this.audioContext.createBufferSource();
            src.buffer = buf;
            src.connect(this.masterGain || this.audioContext.destination);
            src.start(0);
            // 关键物理时间：等待声卡硬件握手加电稳定 (150ms)
            await new Promise(r => setTimeout(r, 150));
          } catch {}
        }
        this.isReady = true;
      } finally {
        this._readyPromise = null;
      }
    })();

    return this._readyPromise;
  }

  /** 获取当前已创建的共享 AudioContext（供侧音等辅助节点复用） */
  getContext() {
    return this.audioContext;
  }

  /** 供外部干扰引擎（QSB/QRH）受控调制主增益与载波频率 */
  applyExternalModulation({ gainMultiplier, freqHz, timeConstant = 0.035 } = {}) {
    if (!this.audioContext) return;
    const now = this.audioContext.currentTime;
    if (this.masterGain && gainMultiplier !== undefined) {
      const baseGain = Math.min(Math.max((this.volume !== undefined ? this.volume : 100) / 100, 0), 1);
      const targetGain = Math.max(0.02, baseGain * gainMultiplier);
      this.masterGain.gain.setTargetAtTime(targetGain, now, timeConstant);
    }
    if (this.osc) {
      const targetFreq = freqHz !== undefined ? freqHz : (this.playbackConfig?.freq || 600);
      this.osc.frequency.setTargetAtTime(targetFreq, now, timeConstant);
    }
  }

  /** 恢复外部干扰调制前的主音量与载波频率基线 */
  resetExternalModulation(fallbackFreq = 600, timeConstant = 0.03) {
    if (!this.audioContext) return;
    const now = this.audioContext.currentTime;
    if (this.masterGain) {
      const baseGain = Math.min(Math.max((this.volume !== undefined ? this.volume : 100) / 100, 0), 1);
      try {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(baseGain, now, timeConstant);
      } catch {
        // 忽略上下文异常
      }
    }
    if (this.osc) {
      const baseFreq = this.playbackConfig?.freq || fallbackFreq;
      try {
        this.osc.frequency.cancelScheduledValues(now);
        this.osc.frequency.setTargetAtTime(baseFreq, now, timeConstant);
      } catch {
        // 忽略上下文异常
      }
    }
  }

  setOutputVolume(volumePercent) {
    this.volume = volumePercent;
    if (!this.masterGain || !this.audioContext) return;
    const gain = Math.min(Math.max(volumePercent / 100, 0), 1);
    try {
      this.masterGain.gain.setValueAtTime(gain, this.audioContext.currentTime);
    } catch {
      this.masterGain.gain.value = gain;
    }
  }

  updateConfig(config) {
    const oldWpm = this.playbackConfig.wpm;
    const oldNumberMode = this.playbackConfig.numberMode;

    this.playbackConfig = { ...this.playbackConfig, ...config };
    this._applyWaveformAndFrequency();

    const wpmChanged = config.wpm !== undefined && Number(config.wpm) !== Number(oldWpm);
    const numberModeChanged = config.numberMode !== undefined && config.numberMode !== oldNumberMode;

    // 关键机制：若在播放过程中动态改变了发报速度 (WPM) 或数码模式 (numberMode)，
    // 立即对音频管道执行下字符无缝热重调度，确保当前字符自然发音完毕后，从下一个字符 100% 立即采用新速率与新码表
    if (this.playbackState.isPlaying && !this.playbackState.isPaused && (wpmChanged || numberModeChanged)) {
      this._rescheduleFromNextChar();
    } else if ((wpmChanged || numberModeChanged) && this.queue.length > 0) {
      const startIndex = Math.max(0, this.queueIndex || 0);
      this._refreshQueueNumberMode(startIndex, this.playbackConfig.numberMode);
      this._recomputeTimelineOffsets(startIndex);
    }

    Object.assign(this.session.options, config);

    this._emitStateChange();
  }

  /**
   * 热重调度核心：在不打断当前发声音符的前提下，精确清空未发声的硬件事件并从“下一个字符”立即生效新配置
   */
  _rescheduleFromNextChar() {
    if (!this.queue || this.queue.length === 0) return;

    const now = this.audioContext ? this.audioContext.currentTime : 0;
    const dotSec = 1.2 / this.playbackConfig.wpm;
    let previousIndex = -1;
    let nextIndex = this.queueIndex;
    let nextStart = Math.max(now, this.nextNoteTime);

    // Preserve only characters whose sound has actually started. A character
    // scheduled during the lead-in is still pending, including queue[0].
    for (let i = 0; i < this.queue.length; i++) {
      const item = this.queue[i];
      if (item.startTime === undefined) continue;
      if (item.startTime > now) {
        nextIndex = i;
        nextStart = item.startTime;
        break;
      }
      if (item.code !== null) previousIndex = i;
    }

    let cutOffTime = now;
    let nextOffsetMs;
    if (previousIndex >= 0) {
      const previous = this.queue[previousIndex];
      nextIndex = previousIndex + 1;
      while (nextIndex < this.queue.length && this.queue[nextIndex].code === null) nextIndex++;
      if (nextIndex >= this.queue.length) return;

      const toneEnd = previous.toneEndTime;
      // Keep the final release ramp at toneEnd; cancelling AT its endpoint
      // would remove that ramp and clip the last tone's envelope.
      cutOffTime = toneEnd > now ? toneEnd + 0.000001 : now;
      const hasWordGap = nextIndex > previousIndex + 1;
      // Retiming is based on the end of sound, not the old 3-unit char gap.
      // If a faster setting's gap has already elapsed, never rewind time.
      nextStart = Math.max(cutOffTime, toneEnd + (hasWordGap ? 7 : 3) * dotSec);
      previous.endTime = hasWordGap ? toneEnd + 3 * dotSec : nextStart;
      previous.timelineDurationMs = (previous.endTime - previous.startTime) * 1000;
      previous.timelineEndMs = previous.timelineStartMs + previous.timelineDurationMs;
      nextOffsetMs = previous.timelineEndMs;

      if (hasWordGap) {
        const gap = this.queue[previousIndex + 1];
        gap.startTime = previous.endTime;
        gap.endTime = nextStart;
        gap.unitMs = dotSec * 1000;
        gap.timelineStartMs = nextOffsetMs;
        gap.timelineDurationMs = (nextStart - gap.startTime) * 1000;
        gap.timelineEndMs = nextOffsetMs + gap.timelineDurationMs;
        nextOffsetMs = gap.timelineEndMs;
      }
    }
    if (nextIndex >= this.queue.length) {
      if (previousIndex >= 0) {
        this._timelineVersion = (this._timelineVersion || 0) + 1;
      }
      return;
    }

    this._scheduleEpoch = (this._scheduleEpoch || 0) + 1;
    if (this.oscGain) {
      try {
        this.oscGain.gain.cancelScheduledValues(cutOffTime);
        this.oscGain.gain.setValueAtTime(0, cutOffTime);
      } catch {}
    }

    // Cancelled lookahead entries must not masquerade as already scheduled
    // on a second speed change, pause, or progress query.
    for (let i = nextIndex; i < this.queue.length; i++) {
      delete this.queue[i].startTime;
      delete this.queue[i].endTime;
      delete this.queue[i].toneEndTime;
    }
    this.queueIndex = nextIndex;
    this._progressCursor = Math.min(
      this._progressCursor || 0,
      Math.max(this._scheduledStartIdx || 0, previousIndex >= 0 ? previousIndex : nextIndex)
    );
    this.nextNoteTime = nextStart;
    this._refreshQueueNumberMode(nextIndex, this.playbackConfig.numberMode);
    this._recomputeTimelineOffsets(nextIndex, nextOffsetMs);
    this.scheduler();
  }


  /**
   * 刷新队列中指定范围的数字电码 Token
   */
  _refreshQueueNumberMode(startIndex, newMode) {
    if (!this.queue) return;
    for (let i = startIndex; i < this.queue.length; i++) {
      const item = this.queue[i];
      if (item && /[0-9]/.test(item.char)) {
        const newCode = getCharMorseCode(item.char, newMode);
        if (newCode) {
          item.code = newCode;
          if (item.rawToken) {
            item.rawToken.code = newCode;
          }
        }
      }
    }
    if (this.session && this.session.options) {
      this.session.options.numberMode = newMode;
    }
  }



  /**
   * 硬件管道发音：通过门控 GainNode 包络开关正弦波发声 (与小程序完全一致)
   * 物理级 0 延迟、0 丢划、0 拓扑重排
   */
  scheduleTone(durationSec, startTime) {
    const now = this.audioContext ? this.audioContext.currentTime : startTime;
    const actualStart = Math.max(startTime, now);
    if (!this.audioContext || !this.oscGain) return actualStart;
    const gain = this.oscGain.gain;
    const fade = Math.min(TONE_FADE_SECONDS, durationSec * 0.25);

    try {
      gain.setValueAtTime(0, actualStart);
      gain.linearRampToValueAtTime(TONE_VOLUME, actualStart + fade);
      gain.setValueAtTime(TONE_VOLUME, actualStart + durationSec - fade);
      gain.linearRampToValueAtTime(0, actualStart + durationSec);
    } catch {
      try {
        gain.setValueAtTime(TONE_VOLUME, actualStart);
        gain.setValueAtTime(0, actualStart + durationSec);
      } catch {}
    }
    return actualStart;
  }

  /**
   * 停止当前所有正在发音的节点 (3ms 指数软淡出，无爆音)
   */
  stopActiveNodes(soft = true) {
    if (!this.audioContext || !this.oscGain) return;
    const now = this.audioContext.currentTime;
    const gain = this.oscGain.gain;

    try {
      if (soft) {
        if (typeof gain.cancelAndHoldAtTime === 'function') {
          gain.cancelAndHoldAtTime(now);
        } else {
          gain.cancelScheduledValues(now);
        }
        gain.setTargetAtTime(0, now, 0.003);
      } else {
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(0, now);
      }
    } catch {
      try {
        gain.cancelScheduledValues(now);
        gain.value = 0;
      } catch {}
    }
  }

  /**
   * 统一停音与调度器关闭（收敛所有播放重新开始、暂停、停止、seek跳转操作）
   */
  _stopPlaybackEngine({ soft = true, clearQueue = false, stopRequested = false } = {}) {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.stopActiveNodes(soft);
    if (clearQueue) {
      this.queue = [];
      this.queueIndex = 0;
    }
    this._scheduledStartIdx = 0;
    this._progressCursor = 0;
    if (stopRequested) {
      this._transitionTo(AUDIO_STATE.STOPPED, { activeMarker: null });
      this._lastPlaybackTimeMs = 0;
    }
    if (this.callbacks.onMarkerPlay) {
      this.callbacks.onMarkerPlay(null);
    }
  }

  async _startPlaybackEngine({ leadTimeSec = null } = {}) {
    await this.ensureReady();

    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

    this._transitionTo(AUDIO_STATE.PLAYING);

    // 在真正的报底/=== 前强行播放 350ms 空白音频流（热恢复 150ms）
    const leadIn = leadTimeSec !== null ? leadTimeSec : 0.35;
    const now = this.audioContext ? this.audioContext.currentTime : 0;

    // 方案实施：强行向声卡输出 350ms 人耳听不到的硬件激活波形 (25Hz 亚音频, 幅度 0.002)
    // 突破声卡驱动静音门限 (Noise Gate) 与低功耗休眠，强制 DAC 芯片瞬间全速加电稳态，彻底摆脱预热
    if (this.audioContext) {
      try {
        const sampleRate = this.audioContext.sampleRate || 44100;
        const frameCount = Math.max(1, Math.floor(sampleRate * leadIn));
        const wakeBuffer = this.audioContext.createBuffer(1, frameCount, sampleRate);
        const channelData = wakeBuffer.getChannelData(0);
        const freq = 25; // 25Hz 次音频
        const amplitude = 0.002; // -54dB 远低于人耳听觉下限与环境底噪，完全听不到但对硬件是真实信号
        for (let i = 0; i < frameCount; i++) {
          channelData[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
        }
        const wakeSource = this.audioContext.createBufferSource();
        wakeSource.buffer = wakeBuffer;
        wakeSource.connect(this.masterGain || this.audioContext.destination);
        wakeSource.start(now);
      } catch (e) {
        console.warn('Inaudible wake stream error:', e);
      }
    }
    
    // 清理历史调度残留，杜绝 setTargetAtTime 渐近线污染首个音符的 linearRamp 包络
    if (this.oscGain) {
      try {
        this.oscGain.gain.cancelScheduledValues(now);
        this.oscGain.gain.setValueAtTime(0, now);
      } catch {}
    }

    // A paused character is replayed from its start. Old lookahead timestamps
    // no longer belong to this run, particularly after a paused config change.
    for (let i = 0; i < this.queue.length; i++) {
      delete this.queue[i].startTime;
      delete this.queue[i].endTime;
      delete this.queue[i].toneEndTime;
    }
    this._recomputeTimelineOffsets(this.queueIndex);
    this._scheduledStartIdx = this.queueIndex;
    this._progressCursor = this.queueIndex;
    this.nextNoteTime = now + leadIn;

    // 启动 25ms Lookahead 调度心跳
    if (typeof window !== 'undefined' || typeof setInterval !== 'undefined') {
      this.timerId = setInterval(() => this.scheduler(), LOOKAHEAD_INTERVAL_MS);
    }

    // 关键优化：启动时立即执行一次调度填充，绝不等待第一个 25ms 延迟
    this.scheduler();
  }

  /**
   * 将报头/报尾标记分词入队，同时保留原始字符大小写用于浮层逐字展示
   */
  _appendMarkerTokens(queue, trimmedMarker, type, numberMode) {
    const tokens = textToMorseTokens(trimmedMarker, numberMode);
    // textToMorseTokens 会将 tok.char 转为大写以便查表，此处按 tok.index 还原原始字符
    const markerChars = tokens.map((tok) => (
      tok.code === null ? ' ' : (trimmedMarker[tok.index] ?? tok.char)
    ));
    for (let i = 0; i < tokens.length; i++) {
      queue.push({
        ...tokens[i],
        type,
        markerText: trimmedMarker,
        markerChars,
        markerIndex: i
      });
    }
  }

  /**
   * 构建待播放的 Token 队列
   */
  _buildQueue(text, options = {}) {
    const {
      numberMode = this.playbackConfig.numberMode,
      startIndex = 0,
      prefixMarker = '',
      suffixMarker = '',
      enableMarkers = false
    } = options;

    const queue = [];

    // 1. 报头起止符
    if (startIndex === 0 && enableMarkers && prefixMarker && prefixMarker.trim()) {
      const trimmedPrefix = prefixMarker.trim();
      this._appendMarkerTokens(queue, trimmedPrefix, 'prefix', numberMode);
      queue.push({ char: ' ', code: null, type: 'prefix_gap', markerText: trimmedPrefix });
    }

    // 2. 正文 Tokens
    const bodyTokens = textToMorseTokens(text, numberMode);
    for (const tok of bodyTokens) {
      if (tok.index >= startIndex) {
        queue.push({ ...tok, type: 'body', rawToken: tok });
      }
    }

    // 3. 报尾起止符
    if (enableMarkers && suffixMarker && suffixMarker.trim()) {
      const trimmedSuffix = suffixMarker.trim();
      queue.push({ char: ' ', code: null, type: 'suffix_gap', markerText: trimmedSuffix });
      this._appendMarkerTokens(queue, trimmedSuffix, 'suffix', numberMode);
    }

    this.queue = normalizeMorseTokenGaps(queue);
    this.queueIndex = 0;
    this._scheduledStartIdx = 0;
    this._progressCursor = 0;
    this._recomputeTimelineOffsets();
    return this.queue;
  }

  /**
   * 预计算队列中每一个字符在整段文本时间轴上的理论毫秒刻度 (纯只读元数据)
   */
  _recomputeTimelineOffsets(startIndex = 0, startOffsetMs = this.queue?.[startIndex - 1]?.timelineEndMs ?? 0) {
    if (!this.queue) return;
    const dotMs = (1200 / Math.max(5, Math.min(60, Number(this.playbackConfig.wpm) || 20)));
    let offsetMs = startOffsetMs;

    for (let i = startIndex; i < this.queue.length; i++) {
      const item = this.queue[i];
      item.timelineStartMs = offsetMs;
      item.unitMs = dotMs;

      if (item.code === null) {
        const dur = 4 * dotMs;
        item.timelineDurationMs = dur;
        offsetMs += dur;
      } else {
        let code = item.code;
        if (/[0-9]/.test(item.char)) {
          const c = getCharMorseCode(item.char, this.playbackConfig.numberMode);
          if (c) code = c;
        }
        let dur = 0;
        const symbols = code.split('');
        for (let s = 0; s < symbols.length; s++) {
          dur += symbols[s] === '-' ? 3 * dotMs : 1 * dotMs;
          if (s < symbols.length - 1) dur += 1 * dotMs;
        }
        dur += 3 * dotMs; // 字符后 3 dots 间隙
        item.timelineDurationMs = dur;
        offsetMs += dur;
      }
      item.timelineEndMs = offsetMs;
    }

    this._timelineVersion = (this._timelineVersion || 0) + 1;
  }

  /**
   * 调度器主轮询 (W3C Lookahead Loop)
   */
  scheduler() {
    if (!this.audioContext || !this.playbackState.isPlaying || this.playbackState.isPaused) return;

    const dotSec = (1200 / this.playbackConfig.wpm) / 1000;

    // 前瞻 150ms 批量填充硬件管道
    while (this.queueIndex < this.queue.length && this.nextNoteTime < this.audioContext.currentTime + SCHEDULE_AHEAD_TIME_SEC) {
      const item = this.queue[this.queueIndex];
      const plannedStart = this.nextNoteTime;
      item.startTime = plannedStart;
      item.unitMs = dotSec * 1000;

      const currentEpoch = this._scheduleEpoch;

      if (item.code === null) {
        // 空格/间隔: 标准 4 dots 词间间隔 (加前置字符尾部 3 dots = 标准 7 dots)
        this.nextNoteTime += 4 * dotSec;
      } else {
        // 点划发射：如果是数字，始终确保以最新的 numberMode 编码为准 (双重保障)
        let activeCode = item.code;
        if (/[0-9]/.test(item.char)) {
          const latestCode = getCharMorseCode(item.char, this.playbackConfig.numberMode);
          if (latestCode) {
            activeCode = latestCode;
            item.code = latestCode;
            if (item.rawToken) item.rawToken.code = latestCode;
          }
        }

        const symbols = activeCode.split('');
        for (let s = 0; s < symbols.length; s++) {
          const sym = symbols[s];
          const durSec = sym === '-' ? 3 * dotSec : 1 * dotSec;
          const actualStart = this.scheduleTone(durSec, this.nextNoteTime);
          if (s === 0) {
            item.startTime = actualStart;
            item.timelineStartMs += (actualStart - plannedStart) * 1000;
          }
          // Shift every following symbol too: clamping just this tone would
          // steal its delay from the next element/character/word gap.
          this.nextNoteTime = actualStart + durSec;
          if (s < symbols.length - 1) {
            this.nextNoteTime += 1 * dotSec; // 字符内点划间隙 1 dot
          }
        }
        item.toneEndTime = this.nextNoteTime;
        this.nextNoteTime += 3 * dotSec; // 字符间间隙 3 dots
      }


      item.endTime = this.nextNoteTime;
      const durationMs = (item.endTime - item.startTime) * 1000;
      const retimed = Math.abs(durationMs - item.timelineDurationMs) > 1e-7 || item.startTime !== plannedStart;
      item.timelineDurationMs = durationMs;
      item.timelineEndMs = item.timelineStartMs + durationMs;
      this.queueIndex++;
      if (retimed) {
        this._recomputeTimelineOffsets(this.queueIndex);
        this._emitStateChange();
      }

      const curStartTime = item.startTime;
      if (item.type === 'prefix' || item.type === 'suffix') {
        if (item.code !== null) {
          const delayMs = Math.max(0, (curStartTime - this.audioContext.currentTime) * 1000);
          setTimeout(() => {
            if (currentEpoch !== this._scheduleEpoch) return;
            if (this.playbackState.isPlaying && !this.playbackState.isPaused && !this.playbackState.stopRequested) {
              const markerPayload = {
                type: item.type,
                text: item.markerText,
                chars: item.markerChars || Array.from(item.markerText || ''),
                charIndex: item.markerIndex ?? 0
              };
              this.playbackState.activeMarker = markerPayload;
              this._emitStateChange({ activeMarker: markerPayload });
              if (this.callbacks.onMarkerPlay) {
                this.callbacks.onMarkerPlay(markerPayload);
              }
            }
          }, delayMs);
        }
      } else if (item.type === 'body') {
        if (item.code !== null) {
          const delayMs = Math.max(0, (curStartTime - this.audioContext.currentTime) * 1000);
          setTimeout(() => {
            if (currentEpoch !== this._scheduleEpoch) return;
            if (this.playbackState.isPlaying && !this.playbackState.isPaused && !this.playbackState.stopRequested) {
              if (this.playbackState.activeMarker !== null) {
                this.playbackState.activeMarker = null;
                this._emitStateChange({ activeMarker: null });
              }
              if (this.callbacks.onCharPlay) {
                this.callbacks.onCharPlay(item.rawToken);
              }
            }
          }, delayMs);
        }
      }

    }

    // 播放完毕检测
    if (this.queueIndex >= this.queue.length) {
      if (this.audioContext.currentTime >= this.nextNoteTime) {
        this.stop();
        if (this.callbacks.onComplete) {
          this.callbacks.onComplete();
        }
      }
    }
  }

  // ==========================================
  // 统一对外高级播放控制 API (Facade)
  // ==========================================

  /**
   * 统一播放/重播入口 (原子互斥)
   */
  async play(text, options = {}) {
    return this._runCommand(() => this._playInternal(text, options));
  }

  async _playInternal(text, options = {}) {
    // 软停上一段调度并保留资源
    this._stopPlaybackEngine({ soft: true, clearQueue: false, stopRequested: false });

    const isNewText = text !== undefined && text !== null && text !== this.session.text;
    const targetText = text !== undefined && text !== null ? text : this.session.text;
    const baseOptions = isNewText ? {} : this.session.options;
    const mergedOptions = { ...baseOptions, ...options };

    const {
      wpm = this.playbackConfig.wpm,
      freq = this.playbackConfig.freq,
      numberMode = this.playbackConfig.numberMode,
      useHarmonics = this.playbackConfig.useHarmonics,
      startIndex = 0,
      prefixMarker = '',
      suffixMarker = '',
      enableMarkers = false,
      onCharPlay,
      onMarkerPlay,
      onComplete
    } = mergedOptions;

    this.playbackConfig = { wpm, freq, numberMode, useHarmonics };
    this._applyWaveformAndFrequency();

    this.callbacks = {
      onCharPlay: onCharPlay || this.callbacks.onCharPlay,
      onMarkerPlay: onMarkerPlay || this.callbacks.onMarkerPlay,
      onComplete: onComplete || this.callbacks.onComplete
    };

    // 持久化当前会话
    this.session = {
      text: targetText,
      options: mergedOptions,
      startIndex
    };

    const queue = this._buildQueue(targetText, {
      numberMode,
      startIndex,
      prefixMarker,
      suffixMarker,
      enableMarkers
    });

    if (queue.length === 0) {
      this._transitionTo(AUDIO_STATE.IDLE);
      return;
    }

    await this._startPlaybackEngine();
  }

  /**
   * 统一播放/暂停一键切换 (最高频的极简外部入口)
   * 支持传文本，或传入异步文本提供函数 textProvider
   */
  async toggle(textProvider, options = {}) {
    return this._runCommand(async () => {
      if (this.playbackState.isPlaying && !this.playbackState.isPaused) {
        this.pause();
        return { action: 'paused' };
      }

      if (this.playbackState.isPlaying && this.playbackState.isPaused) {
        await this._resumeInternal();
        return { action: 'resumed' };
      }

      let text = '';
      let dynamicOpts = { ...options };

      if (typeof textProvider === 'function') {
        const res = await textProvider();
        if (typeof res === 'string') {
          text = res.trim() ? res : (this.session.text || '');
        } else if (res && typeof res === 'object') {
          text = (res.text && res.text.trim()) ? res.text : (this.session.text || '');
          if (res.startIndex !== undefined) dynamicOpts.startIndex = res.startIndex;
        }
      } else if (typeof textProvider === 'string' && textProvider.trim()) {
        text = textProvider;
      } else if (this.session.text) {
        text = this.session.text;
      }

      if (!text || !text.trim()) {
        return { action: 'empty' };
      }

      await this._playInternal(text, dynamicOpts);
      return { action: 'started' };
    });
  }

  /**
   * 暂停播放 (软淡出停音并保留游标位置)
   */
  pause() {
    if (!this.playbackState.isPlaying || this.playbackState.isPaused) return;

    const now = this.audioContext ? this.audioContext.currentTime : 0;

    // 状态精确回退：将游标回退至实际正在发声或尚未发声的项目（消除前瞻缓冲区的时间超前）
    let found = false;
    for (let i = 0; i < this.queue.length; i++) {
      const it = this.queue[i];
      if (it.startTime !== undefined && (it.endTime > now || it.startTime > now)) {
        this.queueIndex = i;
        found = true;
        break;
      }
    }
    if (!found && this.queue.length > 0 && this.queueIndex >= this.queue.length) {
      this.queueIndex = Math.max(0, this.queue.length - 1);
    }

    try {
      this._lastPlaybackTimeMs = this.getPlaybackProgress().timeMs;
    } catch {}

    this._stopPlaybackEngine({ soft: true, clearQueue: false, stopRequested: false });
    this._transitionTo(AUDIO_STATE.PAUSED);
  }

  /**
   * 恢复播放 (外部公开接口，原子排队)
   */
  async resume() {
    return this._runCommand(() => this._resumeInternal());
  }

  /**
   * 恢复播放核心内部执行（供 toggle 与 resume 内部无死锁复用）
   */
  async _resumeInternal() {
    if (!this.playbackState.isPlaying || !this.playbackState.isPaused) return;
    this.playbackState.isPaused = false;
    this.playbackState.stopRequested = false;
    await this._startPlaybackEngine({ leadTimeSec: 0.15 });
  }

  /**
   * 彻底停止播放 (重置锁队列，确保状态机彻底纯净复位)
   */
  stop() {
    this._commandQueue = Promise.resolve();
    this._stopPlaybackEngine({ soft: true, clearQueue: true, stopRequested: true });
  }

  /**
   * 重新定位播放位置 (支持播放中无缝平滑切播与非播放状态断点对齐)
   * 若外部未传 text，则自动取用当前 session.text
   */
  async seek(startIndex, text, options = {}) {
    return this._runCommand(async () => {
      const targetIdx = Math.max(0, Math.floor(startIndex || 0));
      const targetText = (text !== undefined && text !== null) ? text : this.session.text;
      const targetOpts = { ...this.session.options, ...options, startIndex: targetIdx };

      const wasPlaying = this.playbackState.isPlaying && !this.playbackState.isPaused;
      const wasPaused = this.playbackState.isPlaying && this.playbackState.isPaused;

      if (wasPlaying) {
        return this._playInternal(targetText, targetOpts);
      }

      // 非播放态：重建队列并对准游标，保留暂停或停止状态
      this._stopPlaybackEngine({ soft: true, clearQueue: false, stopRequested: false });
      this.session = {
        text: targetText,
        options: targetOpts,
        startIndex: targetIdx
      };
      this._buildQueue(targetText, targetOpts);

      if (wasPaused) {
        this._transitionTo(AUDIO_STATE.PAUSED);
      } else {
        this._transitionTo(AUDIO_STATE.STOPPED);
      }
    });
  }

  /**
   * 纯只读高精度物理播放进度查询接口 (Read-Only Direct Hardware Timeline)
   * 零侵入、零副作用，直接读取声卡 DAC 当前真实发音在全曲莫尔斯时间轴上的毫秒刻度
   * @returns {{ isPlaying: boolean, isPaused: boolean, timeMs: number, activeToken: object|null, activeMarker: object|null }}
   */
  getPlaybackProgress() {
    if (!this.audioContext || !this.playbackState.isPlaying) {
      return {
        isPlaying: false,
        isPaused: this.playbackState.isPaused,
        timeMs: this._lastPlaybackTimeMs || 0,
        activeToken: null,
        activeMarker: this.playbackState.activeMarker
      };
    }

    if (this.playbackState.isPaused) {
      return {
        isPlaying: true,
        isPaused: true,
        timeMs: this._lastPlaybackTimeMs || 0,
        activeToken: null,
        activeMarker: this.playbackState.activeMarker
      };
    }

    const now = this.audioContext.currentTime;
    let currentItem = null;

    if (this.queue && this.queue.length > 0) {
      const len = this.queue.length;
      let startIdx = Math.max(0, Math.min(this._progressCursor || 0, len - 1));
      const hintItem = this.queue[startIdx];
      if (!hintItem || hintItem.startTime === undefined || now < hintItem.startTime) {
        startIdx = Math.max(0, Math.min(this._scheduledStartIdx || 0, len - 1));
        const baseItem = this.queue[startIdx];
        if (!baseItem || baseItem.startTime === undefined || now < baseItem.startTime) {
          startIdx = 0;
        }
      }

      for (let i = startIdx; i < len; i++) {
        const it = this.queue[i];
        if (it.startTime !== undefined && it.endTime !== undefined) {
          if (now < it.endTime) {
            currentItem = it;
            this._progressCursor = i;
            break;
          }
        } else if (i >= this.queueIndex && i >= (this._scheduledStartIdx || 0)) {
          break;
        }
      }
      if (!currentItem && this.queueIndex > 0) {
        const lastScheduledIdx = Math.min(len - 1, this.queueIndex - 1);
        currentItem = this.queue[lastScheduledIdx];
        this._progressCursor = lastScheduledIdx;
      }
    }

    let calculatedMs = 0;
    if (currentItem && currentItem.startTime !== undefined) {
      const baseMs = currentItem.timelineStartMs !== undefined ? currentItem.timelineStartMs : 0;
      const offsetMs = Math.max(0, (now - currentItem.startTime) * 1000);
      calculatedMs = Math.max(0, baseMs + offsetMs);
    } else if (this.queue && this.queue[0] && this.queue[0].timelineStartMs !== undefined) {
      calculatedMs = this.queue[0].timelineStartMs;
    }

    this._lastPlaybackTimeMs = calculatedMs;

    return {
      isPlaying: true,
      isPaused: false,
      timeMs: calculatedMs,
      activeToken: (currentItem && currentItem.type === 'body') ? currentItem.rawToken : null,
      activeMarker: (currentItem && (currentItem.type === 'prefix' || currentItem.type === 'suffix'))
        ? {
            type: currentItem.type,
            text: currentItem.markerText,
            chars: currentItem.markerChars || Array.from(currentItem.markerText || ''),
            charIndex: currentItem.markerIndex ?? 0
          }
        : null
    };
  }
}

export default new DesktopAudioPlayer();
