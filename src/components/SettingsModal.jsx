import React, { useState, useEffect, useRef } from 'react';
import { X, Save } from 'lucide-react';
import { useI18n } from '../i18n';
import { loadRememberWindowState, saveRememberWindowState } from '../utils/windowStatePrefs';

export default function SettingsModal({ isOpen, onClose }) {
  const [morseSpeed, setMorseSpeed] = useState(20);
  const [morseFreq, setMorseFreq] = useState(700);
  const [startupBehavior, setStartupBehavior] = useState('restore');
  const [rememberWindowState, setRememberWindowState] = useState(true);
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const initialRememberWindowStateRef = useRef(true);

  const { t, activeLang } = useI18n();

  // 读取保存的设置（打开弹窗时刷新一次）
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setSaveError('');

    const savedSpeed = localStorage.getItem('pref_morse_speed');
    const savedFreq = localStorage.getItem('pref_morse_freq');
    const savedStartup = localStorage.getItem('pref_startup');
    if (savedSpeed) setMorseSpeed(Number(savedSpeed));
    if (savedFreq) setMorseFreq(Number(savedFreq));
    if (savedStartup) setStartupBehavior(savedStartup);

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

  // ESC 键关闭弹窗
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleSave = async () => {
    if (isSaving) return;
    setSaveError('');

    if (rememberWindowState !== initialRememberWindowStateRef.current) {
      setIsSaving(true);
      try {
        const ok = await saveRememberWindowState(rememberWindowState);
        if (!ok) {
          setRememberWindowState(initialRememberWindowStateRef.current);
          setSaveError(
            activeLang === 'en'
              ? 'Failed to sync window state preference. Reverted.'
              : '保存窗口记忆设置失败，已恢复原状态，请重试。'
          );
          return;
        }
        initialRememberWindowStateRef.current = rememberWindowState;
      } finally {
        setIsSaving(false);
      }
    }

    localStorage.setItem('pref_morse_speed', morseSpeed);
    localStorage.setItem('pref_morse_freq', morseFreq);
    localStorage.setItem('pref_startup', startupBehavior);

    // 通知其他组件设置已更改
    window.dispatchEvent(new Event('moyu_settings_changed'));
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed top-8 inset-x-0 bottom-0 bg-backdrop z-[100] flex items-center justify-center backdrop-blur-sm select-none">
      <div className="bg-surface-card border border-line-strong rounded-lg shadow-2xl w-[480px] max-w-[90vw] overflow-hidden flex flex-col">

        {/* Modal Header */}
        <div className="h-10 flex items-center justify-between px-4 bg-surface-subtle border-b border-line-default">
          <span className="font-bold text-[13px] text-ink-base">{t('settings.title')}</span>
          <button onClick={onClose} className="text-ink-muted hover:text-ink-primary transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 text-[13px] text-ink-base">

          {/* Startup Behavior */}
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

          <div className="h-px w-full bg-line-default"></div>

          {/* Morse Code Setting */}
          <div className="space-y-4">
            <label className="font-bold block text-ink-primary">{t('settings.audio')}</label>

            <div className="grid grid-cols-[130px_1fr_40px] items-center gap-3">
              <span className="text-ink-secondary">{t('settings.audio.speed')}</span>
              <input
                type="range"
                min="5" max="40"
                value={morseSpeed}
                onChange={(e) => setMorseSpeed(Number(e.target.value))}
                className="w-full accent-indigo-500"
              />
              <span className="font-mono text-right">{morseSpeed}</span>
            </div>

            <div className="grid grid-cols-[130px_1fr_40px] items-center gap-3">
              <span className="text-ink-secondary">{t('settings.audio.freq')}</span>
              <input
                type="range"
                min="100" max="1200" step="10"
                value={morseFreq}
                onChange={(e) => setMorseFreq(Number(e.target.value))}
                className="w-full accent-indigo-500"
              />
              <span className="font-mono text-right">{morseFreq}</span>
            </div>
          </div>

        </div>

        {/* Modal Footer */}
        <div className="px-4 py-3 bg-surface-subtle border-t border-line-default flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-md border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium"
          >
            {t('settings.cancel')}
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white transition-colors text-[13px] font-medium flex items-center gap-1.5"
          >
            <Save size={14} /> {t('settings.save')}
          </button>
        </div>

      </div>
    </div>
  );
}
