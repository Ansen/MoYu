import React from 'react';
import { useI18n } from '../../i18n';

export default function GroupCountSelector({
  groupCount,
  setGroupCount,
  isCustomCount,
  setIsCustomCount,
  customCountInput,
  setCustomCountInput
}) {
  const { t } = useI18n();

  return (
    <div className="space-y-2">
      <label className="font-bold text-ink-primary flex items-center gap-2">
        <span className="w-1.5 h-3.5 bg-orange-500 rounded-full inline-block"></span>
        {t('generator.groupCount')}
      </label>
      <div className="grid grid-cols-3 gap-2.5">
        {[50, 100].map((cnt) => (
          <button
            key={cnt}
            type="button"
            onClick={() => { setGroupCount(cnt); setIsCustomCount(false); }}
            className={`h-12 px-3 rounded-xl border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              !isCustomCount && groupCount === cnt
                ? 'border-orange-400 dark:border-orange-500/60 bg-orange-50/70 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400 font-semibold shadow-xs'
                : 'border-line-default hover:bg-surface-hover text-ink-secondary'
            }`}
          >
            <span>{t(`generator.groupCount.${cnt}`)}</span>
          </button>
        ))}

        {/* Custom Count */}
        <div
          onClick={() => setIsCustomCount(true)}
          className={`h-12 px-3 rounded-xl border flex items-center justify-between gap-1.5 transition-all cursor-pointer ${
            isCustomCount
              ? 'border-orange-400 dark:border-orange-500/60 bg-orange-50/70 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400 font-semibold shadow-xs'
              : 'border-line-default hover:bg-surface-hover text-ink-secondary'
          }`}
        >
          <span className="text-[16px]">{t('generator.groupLength.custom')}</span>
          <input
            type="number"
            min="1"
            max="2000"
            value={customCountInput}
            onFocus={() => setIsCustomCount(true)}
            onChange={(e) => {
              setIsCustomCount(true);
              setCustomCountInput(e.target.value);
            }}
            className="w-16 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none text-center bg-surface-input border border-line-strong rounded px-1 py-0.5 text-[16px] font-mono text-ink-primary focus:outline-hidden"
          />
        </div>
      </div>
    </div>
  );
}
