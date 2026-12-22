import React from 'react';
import { X, Keyboard, Settings2, PlayCircle, BookOpen } from 'lucide-react';
import { useI18n } from '../i18n';
import Modal from './common/Modal';

export default function HelpModal({ isOpen, onClose }) {
  const { t } = useI18n();

  const header = (
    <div className="h-20 shrink-0 bg-gradient-to-r from-teal-500 to-emerald-600 relative flex items-center justify-between px-6">
      <div className="absolute inset-0 bg-black/10" />
      <h1 className="text-xl font-bold text-white drop-shadow-md z-10 flex items-center gap-2">
        <BookOpen size={20} />
        {t('help.title')}
      </h1>
      <button
        type="button"
        onClick={onClose}
        className="p-1.5 rounded-full bg-black/20 text-white/80 hover:bg-black/40 hover:text-white transition-colors z-20 cursor-pointer"
      >
        <X size={16} />
      </button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      header={header}
      zIndex="z-[9999]"
      closeOnBackdrop
      widthClass="w-full max-w-lg"
      className="mx-4 max-h-[85vh] rounded-2xl border-line-default animate-in fade-in zoom-in-95 duration-200"
      bodyClassName="flex-1 p-6 overflow-y-auto custom-scrollbar space-y-6 text-ink-base"
    >
      {/* 基础操作 */}
      <section>
        <h2 className="text-sm font-bold uppercase tracking-widest text-teal-600 dark:text-teal-400 mb-3 flex items-center gap-2">
          <PlayCircle size={16} />
          {t('help.core.title')}
        </h2>
        <div className="bg-surface-subtle p-4 rounded-xl border border-line-subtle text-[13px] leading-relaxed">
          <p className="mb-2"><strong>{t('help.core.1')}</strong> {t('help.core.1.desc')}</p>
          <p className="mb-2"><strong>{t('help.core.2')}</strong> {t('help.core.2.desc')}</p>
          <p><strong>{t('help.core.3')}</strong> {t('help.core.3.desc')}</p>
        </div>
      </section>

      {/* 发报参数 */}
      <section>
        <h2 className="text-sm font-bold uppercase tracking-widest text-amber-600 dark:text-amber-500 mb-3 flex items-center gap-2">
          <Settings2 size={16} />
          {t('help.settings.title')}
        </h2>
        <div className="bg-surface-subtle p-4 rounded-xl border border-line-subtle text-[13px] leading-relaxed">
          <p className="mb-2"><strong>{t('help.settings.1')}</strong> {t('help.settings.1.desc')}</p>
          <p className="mb-2"><strong>{t('help.settings.2')}</strong> {t('help.settings.2.desc')}</p>
          <p><strong>{t('help.settings.3')}</strong> {t('help.settings.3.desc')}</p>
        </div>
      </section>

      {/* 快捷键 */}
      <section>
        <h2 className="text-sm font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400 mb-3 flex items-center gap-2">
          <Keyboard size={16} />
          {t('help.shortcuts.title')}
        </h2>
        <div className="bg-surface-subtle p-4 rounded-xl border border-line-subtle text-[13px]">
          <div className="flex items-center justify-between py-1.5 border-b border-line-default">
            <span>{t('help.shortcuts.play')}</span>
            <kbd className="px-2 py-1 bg-surface-elevated border border-line-strong rounded shadow-sm text-xs font-mono font-bold">{t('help.shortcuts.play.key')}</kbd>
          </div>
          <div className="flex items-center justify-between py-1.5 border-b border-line-default">
            <span>{t('help.shortcuts.prev')}</span>
            <kbd className="px-2 py-1 bg-surface-elevated border border-line-strong rounded shadow-sm text-xs font-mono font-bold">{t('help.shortcuts.prev.key')}</kbd>
          </div>
          <div className="flex items-center justify-between py-1.5">
            <span>{t('help.shortcuts.next')}</span>
            <kbd className="px-2 py-1 bg-surface-elevated border border-line-strong rounded shadow-sm text-xs font-mono font-bold">{t('help.shortcuts.next.key')}</kbd>
          </div>
        </div>
      </section>
    </Modal>
  );
}
