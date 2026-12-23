import React, { useState, useEffect, useRef } from 'react';
import { Save } from 'lucide-react';
import { useI18n } from '../i18n';
import { MORSE_AUDIO_CONFIG, clampWpm, clampFreq } from '../config/morseAudio';
import { loadRememberWindowState, saveRememberWindowState } from '../utils/windowStatePrefs';
import Modal from './common/Modal';

export default function SettingsModal({ isOpen, onClose }) {
  const [morseSpeed, setMorseSpeed] = useState(MORSE_AUDIO_CONFIG.WPM.DEFAULT);
  const [morseFreq, setMorseFreq] = useState(MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT);
  const [startupBehavior, setStartupBehavior] = useState('restore');
  const [rememberWindowState, setRememberWindowState] = useState(true);
  const [disableCharShortcuts, setDisableCharShortcuts] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const initialRememberWindowStateRef = useRef(true);

  const { t } = useI18n();

  // 读取保存的设置（打开弹窗时刷新一次）
  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    setSaveError('');

    const savedSpeed = localStorage.getItem('pref_morse_speed');
    const savedFreq = localStorage.getItem('pref_morse_freq');
    const savedStartup = localStorage.getItem('pref_startup');
    setMorseSpeed(savedSpeed ? clampWpm(savedSpeed) : MORSE_AUDIO_CONFIG.WPM.DEFAULT);
    setMorseFreq(savedFreq ? clampFreq(savedFreq) : MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT);
    if (savedStartup) setStartupBehavior(savedStartup);
    setDisableCharShortcuts(localStorage.getItem('moyu_disable_char_shortcuts') === 'true');

    loadRememberWindowState().then((val) => {
      if (active) {
        initialRememberWindowStateRef.current = val;
        setRememberWindowState(val);
      }
    });

    return () => {
      active = false;
    };
  }, [isOpen]);

  const handleSave = async () => {
    if (isSaving) return;
    setSaveError('');

    if (rememberWindowState !== initialRememberWindowStateRef.current) {
      setIsSaving(true);
      try {
        const ok = await saveRememberWindowState(rememberWindowState);
        if (!ok) {
          setRememberWindowState(initialRememberWindowStateRef.current);
          setSaveError(t('settings.startup.rememberWindowError'));
          return;
        }
        initialRememberWindowStateRef.current = rememberWindowState;
      } finally {
        setIsSaving(false);
      }
    }

    localStorage.setItem('pref_morse_speed', String(clampWpm(morseSpeed)));
    localStorage.setItem('pref_morse_freq', String(clampFreq(morseFreq)));
    localStorage.setItem('pref_startup', startupBehavior);
    localStorage.setItem('moyu_disable_char_shortcuts', String(disableCharShortcuts));

    // 通知其他组件（如 Reader）设置已更改
    window.dispatchEvent(new Event('moyu_settings_changed'));
    onClose();
  };

  const footer = (
    <>
      <button
        type="button"
        onClick={onClose}
        className="px-4 py-1.5 rounded-md border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium cursor-pointer"
      >
        {t('settings.cancel')}
      </button>
      <button
        type="button"
        onClick={handleSave}
        disabled={isSaving}
        className="px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white transition-colors text-[13px] font-medium flex items-center gap-1.5 cursor-pointer"
      >
        <Save size={14} /> {t('settings.save')}
      </button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('settings.title')}
      footer={footer}
      zIndex="z-[100]"
      widthClass="w-[480px] max-w-[90vw]"
      bodyClassName="p-6 space-y-6 text-[13px] text-ink-base"
    >
      {/* 启动行为 */}
      <div className="space-y-3">
        <label className="font-bold block text-ink-primary">{t('settings.startup')}</label>
        <select
          value={startupBehavior}
          onChange={(e) => setStartupBehavior(e.target.value)}
          className="w-full bg-surface-input border border-line-strong rounded-md px-3 py-1.5 text-ink-primary focus:outline-none focus:border-indigo-500"
        >
          <option value="home">{t('settings.startup.home')}</option>
          <option value="restore">{t('settings.startup.restore')}</option>
        </select>
        <label className="flex items-center gap-2.5 pt-0.5 cursor-pointer group">
          <input
            type="checkbox"
            checked={rememberWindowState}
            onChange={(e) => {
              setRememberWindowState(e.target.checked);
              if (saveError) setSaveError('');
            }}
            className="w-4 h-4 rounded accent-indigo-600 cursor-pointer shrink-0"
          />
          <span className="text-[12.5px] text-ink-secondary group-hover:text-ink-primary transition-colors">
            {t('settings.startup.rememberWindow')}
          </span>
        </label>
        {saveError && (
          <p className="text-[12px] text-rose-600 dark:text-rose-400 font-medium">
            {saveError}
          </p>
        )}
      </div>

      <div className="h-px w-full bg-line-default" />

      {/* 摩尔斯电码音频设置 */}
      <div className="space-y-4">
        <label className="font-bold block text-ink-primary">{t('settings.audio')}</label>

        <div className="grid grid-cols-[130px_1fr_40px] items-center gap-3">
          <span className="text-ink-secondary">{t('settings.audio.speed')}</span>
          <input
            type="range"
            min={MORSE_AUDIO_CONFIG.WPM.MIN}
            max={MORSE_AUDIO_CONFIG.WPM.MAX}
            step={MORSE_AUDIO_CONFIG.WPM.STEP}
            value={morseSpeed}
            onChange={(e) => setMorseSpeed(clampWpm(e.target.value))}
            className="w-full accent-indigo-500"
          />
          <span className="font-mono text-right">{morseSpeed}</span>
        </div>

        <div className="grid grid-cols-[130px_1fr_40px] items-center gap-3">
          <span className="text-ink-secondary">{t('settings.audio.freq')}</span>
          <input
            type="range"
            min={MORSE_AUDIO_CONFIG.FREQUENCY.MIN}
            max={MORSE_AUDIO_CONFIG.FREQUENCY.MAX}
            step={MORSE_AUDIO_CONFIG.FREQUENCY.STEP}
            value={morseFreq}
            onChange={(e) => setMorseFreq(clampFreq(e.target.value))}
            className="w-full accent-indigo-500"
          />
          <span className="font-mono text-right">{morseFreq}</span>
        </div>
      </div>

      <div className="h-px w-full bg-line-default" />

      {/* 键盘快捷键设置 */}
      <div className="space-y-3">
        <label className="font-bold block text-ink-primary">{t('settings.shortcuts')}</label>
        <label className="flex items-center gap-2.5 cursor-pointer group">
          <input
            type="checkbox"
            checked={disableCharShortcuts}
            onChange={(e) => setDisableCharShortcuts(e.target.checked)}
            className="w-4 h-4 rounded accent-indigo-600 cursor-pointer shrink-0"
          />
          <span className="text-[12.5px] text-ink-secondary group-hover:text-ink-primary transition-colors">
            {t('settings.shortcuts.disableChar')}
          </span>
        </label>
      </div>
    </Modal>
  );
}
