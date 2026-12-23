import { useState, useEffect, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import audioPlayer from '../utils/audioPlayer';
import { isTauriRuntime } from '../utils/runtime';
import { clampWpm } from '../config/morseAudio';

// ============================================================================
// 全局硬件串口单例连接管理器（纯 Tauri Rust 原生串口通道）
// 桌面端由底层 Rust 线程按 USB VID 自动探测热插拔并读取，零权限弹窗、即插即用
// ============================================================================
let globalConnected = false;
let globalPortName = null;
let tauriSerialInitialized = false;
const globalListeners = new Set();

function notifyGlobalListeners(byte) {
  for (const listener of globalListeners) {
    try {
      listener.onByte(byte);
    } catch (e) {
      console.error('[SerialSingleton] Listener error:', e);
    }
  }
}

function notifyGlobalConnection(connected, portName = null) {
  globalConnected = connected;
  if (portName !== undefined) {
    globalPortName = portName;
  }
  for (const listener of globalListeners) {
    try {
      listener.onConnectionChange(connected, globalPortName);
    } catch (e) {
      console.error('[SerialSingleton] Connection callback error:', e);
    }
  }
}

function initTauriSerialSingleton() {
  if (tauriSerialInitialized || !isTauriRuntime()) return;
  tauriSerialInitialized = true;

  listen('ch552g-byte', (event) => {
    const byte = Number(event.payload);
    if (!Number.isNaN(byte)) {
      if (!globalConnected) {
        notifyGlobalConnection(true, globalPortName);
      }
      notifyGlobalListeners(byte);
    }
  }).catch((err) => {
    console.warn('[SerialSingleton] Failed to attach ch552g-byte listener:', err);
  });

  listen('ch552g-status', (event) => {
    const payload = event.payload || {};
    notifyGlobalConnection(Boolean(payload.connected), payload.port || null);
  }).catch((err) => {
    console.warn('[SerialSingleton] Failed to attach ch552g-status listener:', err);
  });

  invoke('get_serial_status')
    .then((status) => {
      if (status && typeof status.connected === 'boolean') {
        notifyGlobalConnection(status.connected, status.port || null);
      }
    })
    .catch(() => {});
}

async function connectGlobalSerialPort() {
  if (!isTauriRuntime()) return null;
  initTauriSerialSingleton();
  try {
    const status = await invoke('connect_serial_port');
    if (status && typeof status.connected === 'boolean') {
      notifyGlobalConnection(status.connected, status.port || null);
    }
    return status;
  } catch (err) {
    console.warn('[SerialSingleton] Rust connect_serial_port warning:', err);
    return null;
  }
}

async function disconnectGlobalSerialPort() {
  if (!isTauriRuntime()) return;
  try {
    await invoke('disconnect_serial_port');
  } catch {
    // 忽略断开异常并强制同步状态
  }
  notifyGlobalConnection(false, null);
}

function isInteractiveTarget(target) {
  if (!target || typeof target.closest !== 'function') return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A') {
    return true;
  }
  if (target.isContentEditable) return true;
  return Boolean(target.closest('button, a, input, textarea, select, [role="button"], [role="menuitem"], [role="tab"]'));
}

/**
 * 统一多源按键采集与即时侧音 Hook
 * 1. 支持 Tauri Rust 原生 CH552G 硬件电键与键盘按键
 * 2. 侧音复用 audioPlayer 的共享 AudioContext，挂载独立 osc -> gain -> destination，
 *    确保纯手动打键及静音跟发模式下侧音均可独立即时发声
 * 3. 记录高精度 performance.now() 时间戳事件流
 */
export function useKeyInput({
  enabled = true,
  device = 'keyboard', // 'keyboard' | 'ch552g'
  keyType = 'straight', // 'straight' | 'paddle'
  paddleReverse = false, // false: P14=Dah, P15=Dit; true: P14=Dit, P15=Dah
  wpm = 20,
  frequency = 400,
  volume = 0.8,
  emitKeyState = true,
  onKeyStateChange = null,
  onKeyEvent = null,
  onHardwareActivity = null
}) {
  const [isKeyDown, setIsKeyDown] = useState(false);
  const [pressDuration, setPressDuration] = useState(0);
  const [serialConnected, setSerialConnected] = useState(() => (isTauriRuntime() ? globalConnected : false));
  const [serialPortName, setSerialPortName] = useState(() => globalPortName);

  const isKeyDownRef = useRef(false);
  const keyDownTimeRef = useRef(0);
  const lastPressDurationRef = useRef(0);
  const emitKeyStateRef = useRef(emitKeyState);
  emitKeyStateRef.current = emitKeyState;
  const onKeyStateChangeRef = useRef(onKeyStateChange);
  onKeyStateChangeRef.current = onKeyStateChange;
  const onKeyEventRef = useRef(onKeyEvent);
  onKeyEventRef.current = onKeyEvent;
  const onHardwareActivityRef = useRef(onHardwareActivity);
  onHardwareActivityRef.current = onHardwareActivity;

  // 共享 AudioContext 上的独立侧音节点引用（绝不关闭共享 context）
  const audioCtxRef = useRef(null);
  const oscRef = useRef(null);
  const gainRef = useRef(null);

  const keyTypeRef = useRef(keyType);
  keyTypeRef.current = keyType;
  const paddleReverseRef = useRef(paddleReverse);
  paddleReverseRef.current = paddleReverse;
  const wpmRef = useRef(wpm);
  wpmRef.current = wpm;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const frequencyRef = useRef(frequency);
  frequencyRef.current = frequency;

  // 自动双桨 (Iambic Mode B) 内部状态机
  const ditPaddleRef = useRef(false);
  const dahPaddleRef = useRef(false);
  const keyerRunningRef = useRef(false);
  const latchRef = useRef(null); // 'dit' | 'dah' | null
  const lastElementRef = useRef('dit');
  const keyerTimerRef = useRef(null);

  const notifyKeyState = useCallback((down, duration) => {
    if (duration !== undefined) {
      lastPressDurationRef.current = duration;
    }
    if (emitKeyStateRef.current) {
      if (duration !== undefined) {
        setPressDuration(duration);
      }
      setIsKeyDown(down);
    }
    onKeyStateChangeRef.current?.({
      isKeyDown: down,
      pressDuration: lastPressDurationRef.current
    });
  }, []);

  const disposeSidetoneNodes = useCallback(() => {
    if (oscRef.current) {
      try {
        oscRef.current.stop();
        oscRef.current.disconnect();
      } catch {
        // 忽略已停止节点异常
      }
      oscRef.current = null;
    }
    if (gainRef.current) {
      try {
        gainRef.current.disconnect();
      } catch {
        // 忽略已断开节点异常
      }
      gainRef.current = null;
    }
    audioCtxRef.current = null;
  }, []);

  // 复用 audioPlayer 的共享 AudioContext，挂载独立侧音链路 osc -> gain -> destination
  const initAudio = useCallback(() => {
    try {
      // ensureContext() 在首个 await 前同步创建 AudioContext，保障纯手动打键零延迟就绪
      audioPlayer.ensureContext().catch(() => {});
      const ctx = audioPlayer.getContext();
      if (!ctx) return null;

      if (audioCtxRef.current === ctx && oscRef.current && gainRef.current) {
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        return ctx;
      }

      disposeSidetoneNodes();

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequencyRef.current, ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();

      audioCtxRef.current = ctx;
      oscRef.current = osc;
      gainRef.current = gain;

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    } catch (e) {
      console.warn('[useKeyInput] AudioContext init warning:', e);
      return null;
    }
  }, [disposeSidetoneNodes]);

  // 挂载及首次全局手势时预建侧音节点并唤醒共享声卡
  useEffect(() => {
    initAudio();
    const warmUpHandler = () => {
      const ctx = initAudio();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', warmUpHandler, { once: true, passive: true });
    window.addEventListener('keydown', warmUpHandler, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', warmUpHandler);
      window.removeEventListener('keydown', warmUpHandler);
    };
  }, [initAudio]);

  // 动态更新侧音频率
  useEffect(() => {
    if (oscRef.current && audioCtxRef.current) {
      try {
        oscRef.current.frequency.setTargetAtTime(frequency, audioCtxRef.current.currentTime, 0.01);
      } catch {
        // 忽略上下文异常
      }
    }
  }, [frequency]);

  // 动态更新侧音音量
  useEffect(() => {
    if (gainRef.current && audioCtxRef.current && isKeyDownRef.current) {
      try {
        const now = audioCtxRef.current.currentTime;
        gainRef.current.gain.cancelScheduledValues(now);
        gainRef.current.gain.setTargetAtTime(volume, now, 0.003);
      } catch {
        // 忽略上下文异常
      }
    }
  }, [volume]);

  // 侧音门控开关（3ms 指数软包络防爆音）
  const setTone = useCallback((active) => {
    const ctx = audioCtxRef.current;
    const gain = gainRef.current;
    if (!gain || !ctx) return;
    try {
      const now = ctx.currentTime;
      if (active && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(active ? volumeRef.current : 0, now, 0.003);
    } catch {
      // 忽略上下文异常
    }
  }, []);

  const clearKeyerState = useCallback(() => {
    if (keyerTimerRef.current) {
      clearTimeout(keyerTimerRef.current);
      keyerTimerRef.current = null;
    }
    ditPaddleRef.current = false;
    dahPaddleRef.current = false;
    latchRef.current = null;
    keyerRunningRef.current = false;
  }, []);

  const handleDown = useCallback((source = 'keyboard') => {
    if (isKeyDownRef.current) return;
    isKeyDownRef.current = true;
    const now = performance.now();
    keyDownTimeRef.current = now;
    notifyKeyState(true);

    initAudio();
    setTone(true);
    onKeyEventRef.current?.({ timestamp: now, state: 'DOWN', source });
  }, [initAudio, setTone, notifyKeyState]);

  const handleUp = useCallback((source = 'keyboard') => {
    if (!isKeyDownRef.current) return;
    isKeyDownRef.current = false;
    const now = performance.now();
    const duration = Math.max(10, Math.round(now - keyDownTimeRef.current));
    notifyKeyState(false, duration);

    setTone(false);
    onKeyEventRef.current?.({ timestamp: now, state: 'UP', duration, source });
  }, [setTone, notifyKeyState]);

  // 自动键模式：Iambic Mode B 电子键控发生器
  const triggerKeyer = useCallback(() => {
    if (keyerRunningRef.current) return;
    keyerRunningRef.current = true;

    const playNext = () => {
      let nextElement = null;
      if (latchRef.current) {
        nextElement = latchRef.current;
        latchRef.current = null;
      } else if (ditPaddleRef.current && dahPaddleRef.current) {
        nextElement = lastElementRef.current === 'dit' ? 'dah' : 'dit';
      } else if (ditPaddleRef.current) {
        nextElement = 'dit';
      } else if (dahPaddleRef.current) {
        nextElement = 'dah';
      }

      if (!nextElement) {
        keyerRunningRef.current = false;
        return;
      }

      lastElementRef.current = nextElement;
      const unitMs = Math.round(1200 / clampWpm(wpmRef.current));
      const toneDuration = nextElement === 'dit' ? unitMs : 3 * unitMs;

      const now = performance.now();
      keyDownTimeRef.current = now;
      isKeyDownRef.current = true;
      notifyKeyState(true);
      initAudio();
      setTone(true);
      onKeyEventRef.current?.({ timestamp: now, state: 'DOWN', source: 'paddle' });

      keyerTimerRef.current = setTimeout(() => {
        const upTime = performance.now();
        isKeyDownRef.current = false;
        notifyKeyState(false, toneDuration);
        setTone(false);
        onKeyEventRef.current?.({ timestamp: upTime, state: 'UP', duration: toneDuration, source: 'paddle' });

        keyerTimerRef.current = setTimeout(playNext, unitMs);
      }, toneDuration);
    };

    playNext();
  }, [initAudio, setTone, notifyKeyState]);

  const setPaddleState = useCallback((paddle, isDown) => {
    initAudio();
    if (paddle === 'dit') ditPaddleRef.current = isDown;
    else dahPaddleRef.current = isDown;

    if (!isDown) return;
    if (keyerRunningRef.current) {
      const opposite = paddle === 'dit' ? 'dah' : 'dit';
      if (lastElementRef.current === opposite) {
        latchRef.current = paddle;
      }
    } else {
      triggerKeyer();
    }
  }, [initAudio, triggerKeyer]);

  // 键型切换时复位状态机
  useEffect(() => {
    clearKeyerState();
    isKeyDownRef.current = false;
    setTone(false);
    notifyKeyState(false);
  }, [keyType, clearKeyerState, setTone, notifyKeyState]);

  // 键盘监听：手键 Space；自动键 Space/Z/Left 发点，X/Right/BracketRight 发划（CH552G 硬件模式下关闭键盘监听）
  useEffect(() => {
    if (!enabled || device === 'ch552g') return;

    const isCharShortcutsDisabled = () => {
      try {
        return localStorage.getItem('moyu_disable_char_shortcuts') === 'true';
      } catch {
        return false;
      }
    };

    const onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isInteractiveTarget(e.target)) return;

      if (keyTypeRef.current === 'paddle') {
        const allowCharKeys = !isCharShortcutsDisabled();
        if (
          e.code === 'ArrowLeft' ||
          e.code === 'Space' ||
          (allowCharKeys && (e.code === 'BracketLeft' || e.code === 'KeyZ'))
        ) {
          e.preventDefault();
          if (!e.repeat) setPaddleState('dit', true);
        } else if (
          e.code === 'ArrowRight' ||
          (allowCharKeys && (e.code === 'BracketRight' || e.code === 'KeyX'))
        ) {
          e.preventDefault();
          if (!e.repeat) setPaddleState('dah', true);
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) handleDown('keyboard');
      }
    };

    const onKeyUp = (e) => {
      if (isInteractiveTarget(e.target)) return;

      if (keyTypeRef.current === 'paddle') {
        const allowCharKeys = !isCharShortcutsDisabled();
        if (
          e.code === 'ArrowLeft' ||
          e.code === 'Space' ||
          (allowCharKeys && (e.code === 'BracketLeft' || e.code === 'KeyZ'))
        ) {
          e.preventDefault();
          setPaddleState('dit', false);
        } else if (
          e.code === 'ArrowRight' ||
          (allowCharKeys && (e.code === 'BracketRight' || e.code === 'KeyX'))
        ) {
          e.preventDefault();
          setPaddleState('dah', false);
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleUp('keyboard');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      setTone(false);
      isKeyDownRef.current = false;
    };
  }, [enabled, device, handleDown, handleUp, setPaddleState, setTone]);

  // Tauri 原生串口事件监听与断开保护
  useEffect(() => {
    const listener = {
      onByte: (byte) => {
        const isP14Dit = paddleReverseRef.current;
        const p14Paddle = isP14Dit ? 'dit' : 'dah';
        const p15Paddle = isP14Dit ? 'dah' : 'dit';

        if (byte === 1) {
          onHardwareActivityRef.current?.();
          if (keyTypeRef.current === 'straight') handleDown('serial');
          else setPaddleState(p14Paddle, true);
        } else if (byte === 0) {
          if (keyTypeRef.current === 'straight') handleUp('serial');
          else setPaddleState(p14Paddle, false);
        } else if (byte === 2) {
          // 仅自动键响应 P1.5，防止手键单声道插头误触
          if (keyTypeRef.current === 'paddle') {
            onHardwareActivityRef.current?.();
            setPaddleState(p15Paddle, true);
          }
        } else if (byte === 3) {
          if (keyTypeRef.current === 'paddle') {
            setPaddleState(p15Paddle, false);
          }
        } else if (byte === 0x44 /* 'D' */) {
          onHardwareActivityRef.current?.();
          handleDown('serial');
        } else if (byte === 0x55 /* 'U' */) {
          handleUp('serial');
        }
      },
      onConnectionChange: (connected, portName) => {
        setSerialConnected(connected);
        setSerialPortName(portName || null);
        if (!connected) {
          clearKeyerState();
          if (isKeyDownRef.current) {
            handleUp('serial');
          } else {
            setTone(false);
            setIsKeyDown(false);
          }
        }
      }
    };

    globalListeners.add(listener);

    if (isTauriRuntime()) {
      initTauriSerialSingleton();
      setSerialConnected(globalConnected);
      setSerialPortName(globalPortName);
      invoke('get_serial_status')
        .then((status) => {
          if (status && typeof status.connected === 'boolean') {
            notifyGlobalConnection(status.connected, status.port || null);
          }
        })
        .catch(() => {});
    }

    return () => {
      globalListeners.delete(listener);
    };
  }, [clearKeyerState, handleDown, handleUp, setPaddleState, setTone]);

  // Tauri 桌面端挂载时自动静默尝试连接硬件电键
  useEffect(() => {
    if (!isTauriRuntime()) return;
    initTauriSerialSingleton();
    connectGlobalSerialPort().catch(() => {});
  }, []);

  const connectSerial = useCallback(async () => {
    initAudio();
    await connectGlobalSerialPort();
  }, [initAudio]);

  const disconnectSerial = useCallback(async () => {
    await disconnectGlobalSerialPort();
  }, []);

  // 组件卸载仅清理自身定时器与侧音节点，绝不关闭 audioPlayer 共享 AudioContext
  useEffect(() => {
    return () => {
      clearKeyerState();
      disposeSidetoneNodes();
    };
  }, [clearKeyerState, disposeSidetoneNodes]);

  return {
    isKeyDown,
    pressDuration,
    serialConnected,
    serialPortName,
    connectSerial,
    disconnectSerial,
    manualDown: () => {
      if (keyTypeRef.current === 'paddle') setPaddleState('dit', true);
      else handleDown('touch');
    },
    manualUp: () => {
      if (keyTypeRef.current === 'paddle') setPaddleState('dit', false);
      else handleUp('touch');
    }
  };
}
