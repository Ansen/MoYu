import React, { useState, useRef, useEffect } from 'react';
import { Dices, Shuffle, CaseSensitive, SlidersHorizontal, ChevronDown, Sparkles, Radio } from 'lucide-react';
import { useI18n } from '../../i18n';

// 预设随机报底模式配置
const PRESET_MODES = [
  { mode: 'numbers', icon: Dices, titleKey: 'library.gen.numbers', descKey: 'library.gen.numbers.desc' },
  { mode: 'letters', icon: CaseSensitive, titleKey: 'library.gen.letters', descKey: 'library.gen.letters.desc' },
  { mode: 'mixed', icon: Shuffle, titleKey: 'library.gen.mixed', descKey: 'library.gen.mixed.desc' },
  { mode: 'callsigns', icon: Radio, titleKey: 'library.gen.callsigns', descKey: 'library.gen.callsigns.desc' },
];

/**
 * 书库视图“生成随机报底”快捷下拉菜单。
 */
export default function GeneratorDropdown({
  onSelectMode,
  onOpenCustomModal,
  disabled = false,
  variant = 'default', // 'default' | 'large'
}) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const { t } = useI18n();

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const handleSelect = (mode) => {
    setIsOpen(false);
    onSelectMode(mode);
  };

  const handleOpenCustom = () => {
    setIsOpen(false);
    onOpenCustomModal();
  };

  const isLarge = variant === 'large';
  const triggerClass = `flex items-center gap-2 ${
    isLarge ? 'px-5 py-2.5' : 'px-4 py-2'
  } rounded-lg border border-indigo-100 dark:border-indigo-500/20 bg-indigo-50/50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-all font-medium text-[13px] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50`;

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        disabled={disabled}
        className={triggerClass}
      >
        <Dices size={isLarge ? 18 : 16} className="text-indigo-500 shrink-0" />
        <span>{t('library.gen.button')}</span>
        <ChevronDown
          size={14}
          className={`transition-transform duration-200 opacity-60 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-64 bg-surface-popover border border-line-default shadow-xl rounded-xl p-1.5 z-50 animate-in fade-in slide-in-from-top-2 duration-150 select-none">
          <div className="px-2.5 py-1.5 text-[11px] font-semibold tracking-wider text-ink-muted uppercase flex items-center gap-1.5">
            <Sparkles size={12} className="text-orange-400" />
            <span>{t('library.gen.button')}</span>
          </div>

          <div className="space-y-0.5">
            {PRESET_MODES.map(({ mode, icon: Icon, titleKey, descKey }) => (
              <button
                key={mode}
                type="button"
                onClick={() => handleSelect(mode)}
                className="w-full flex items-start gap-3 px-2.5 py-2 rounded-lg text-left hover:bg-orange-50 dark:hover:bg-orange-500/10 transition-colors group cursor-pointer"
              >
                <div className="p-1.5 rounded-md bg-orange-100/70 dark:bg-orange-500/20 text-orange-600 dark:text-orange-400 mt-0.5 shrink-0 group-hover:scale-105 transition-transform">
                  <Icon size={15} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium text-ink-primary group-hover:text-orange-600 dark:group-hover:text-orange-400">
                    {t(titleKey)}
                  </div>
                  <div className="text-[11px] text-ink-muted">{t(descKey)}</div>
                </div>
              </button>
            ))}
          </div>

          <div className="h-px bg-line-subtle my-1 mx-1" />

          <button
            type="button"
            onClick={handleOpenCustom}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-surface-hover text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
          >
            <SlidersHorizontal size={15} className="text-ink-muted" />
            <div className="flex-1 min-w-0">
              <span className="text-[12px] font-medium block">{t('library.gen.custom')}</span>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
