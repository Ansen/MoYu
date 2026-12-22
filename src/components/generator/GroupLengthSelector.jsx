import React from 'react';
import { useI18n } from '../../i18n';

/**
 * 报底组长与混合模式数字约束选择器（仅 3 个 props，范围由父组件统一约束）。
 *
 * @param {object} props
 * @param {object} props.config 生成器配置对象
 * @param {(patch: object) => void} props.onUpdate 合并更新配置
 * @param {{ minLength: number, maxLength: number, recommendedLength: number, effectiveLength: number, maxAllowedDigits: number, effectiveMaxDigits: number, effectiveDigitSlots: number[] }} props.bounds 派生边界与约束
 */
export default function GroupLengthSelector({ config, onUpdate, bounds }) {
  const { t } = useI18n();
  const {
    presetMode,
    groupLength,
    isCustomLength,
    customLengthInput,
    maxDigitsPerGroup,
    isCustomMaxDigits,
    customMaxDigitsInput,
    digitSlotsInput
  } = config;
  const {
    minLength,
    maxLength,
    recommendedLength,
    effectiveLength,
    maxAllowedDigits,
    effectiveMaxDigits,
    effectiveDigitSlots
  } = bounds;

  if (presetMode === 'callsigns') return null;

  const activePillCls =
    'border-orange-400 dark:border-orange-500/60 bg-orange-50/70 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400 font-semibold shadow-xs';
  const inactivePillCls = 'border-line-default hover:bg-surface-hover text-ink-secondary';

  return (
    <>
      <div className="space-y-2">
        <label className="font-bold text-ink-primary flex items-center gap-2">
          <span className="w-1.5 h-3.5 bg-orange-500 rounded-full inline-block" />
          {t('generator.groupLength')}
        </label>
        <div className="grid grid-cols-3 gap-2.5">
          {[4, 5].map((len) => (
            <button
              key={len}
              type="button"
              onClick={() => onUpdate({ groupLength: len, isCustomLength: false })}
              className={`relative h-12 px-3 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
                !isCustomLength && groupLength === len ? activePillCls : inactivePillCls
              }`}
            >
              <span>{t(`generator.groupLength.${len}`)}</span>
              {recommendedLength === len && (
                <span className="absolute -top-2 right-2 px-1.5 py-0.5 rounded-full bg-orange-500 text-white text-[15px] font-bold tracking-tight shadow-xs leading-none">
                  {t('generator.recommended')}
                </span>
              )}
            </button>
          ))}

          {/* 自定义字长（范围与父组件统一） */}
          <div
            onClick={() => onUpdate({ isCustomLength: true })}
            className={`h-12 px-3 rounded-xl border flex items-center justify-between gap-1.5 transition-all cursor-pointer ${
              isCustomLength ? activePillCls : inactivePillCls
            }`}
          >
            <span className="text-[16px]">{t('generator.groupLength.custom')}</span>
            <input
              type="number"
              min={minLength}
              max={maxLength}
              value={customLengthInput}
              onFocus={() => onUpdate({ isCustomLength: true })}
              onChange={(e) => onUpdate({ isCustomLength: true, customLengthInput: e.target.value })}
              className="w-16 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none text-center bg-surface-input border border-line-strong rounded px-1 py-0.5 text-[16px] font-mono text-ink-primary focus:outline-hidden"
            />
          </div>
        </div>
      </div>

      {/* 混合模式：每组最多数字个数与固定数字位置 */}
      {presetMode === 'mixed' && (
        <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
          <div className="flex items-center justify-between">
            <label className="font-bold text-ink-primary flex items-center gap-2">
              <span className="w-1.5 h-3.5 bg-orange-500 rounded-full inline-block" />
              <span>{t('generator.maxDigitsPerGroup')}</span>
            </label>
            <span className="text-[15px] text-ink-muted font-mono">
              {t('generator.maxDigitsPerGroup.desc', { max: maxAllowedDigits })}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {[1, 2].map((val) => {
              const isDisabled = val > maxAllowedDigits;
              return (
                <button
                  key={val}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => onUpdate({ maxDigitsPerGroup: val, isCustomMaxDigits: false })}
                  className={`h-12 px-3 rounded-xl border flex items-center justify-center transition-all ${
                    isDisabled
                      ? 'border-line-default bg-surface-subtle text-ink-muted cursor-not-allowed opacity-50'
                      : !isCustomMaxDigits && maxDigitsPerGroup === val
                        ? `${activePillCls} cursor-pointer`
                        : `${inactivePillCls} cursor-pointer`
                  }`}
                >
                  <div className="flex items-baseline gap-1">
                    <span className="text-[16px] font-medium leading-none">{val}</span>
                    <span className="text-[15px] font-mono leading-none">{t('generator.maxDigitsPerGroup.unit')}</span>
                  </div>
                </button>
              );
            })}

            <div
              onClick={() => { if (maxAllowedDigits >= 3) onUpdate({ isCustomMaxDigits: true }); }}
              className={`h-12 px-3 rounded-xl border flex items-center justify-between gap-1.5 transition-all ${
                maxAllowedDigits < 3
                  ? 'border-line-default bg-surface-subtle text-ink-muted cursor-not-allowed opacity-50'
                  : isCustomMaxDigits
                    ? `${activePillCls} cursor-pointer`
                    : `${inactivePillCls} cursor-pointer`
              }`}
            >
              <span className="text-[16px]">{t('generator.groupLength.custom')}</span>
              <input
                type="number"
                min={1}
                max={maxAllowedDigits}
                value={customMaxDigitsInput}
                disabled={maxAllowedDigits < 3}
                onFocus={() => { if (maxAllowedDigits >= 3) onUpdate({ isCustomMaxDigits: true }); }}
                onChange={(e) => onUpdate({ isCustomMaxDigits: true, customMaxDigitsInput: e.target.value })}
                className="w-16 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none text-center bg-surface-input border border-line-strong rounded px-1 py-0.5 text-[16px] font-mono text-ink-primary focus:outline-hidden disabled:opacity-50"
              />
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-line-subtle">
            <div className="flex items-center justify-between p-3 rounded-xl bg-surface-subtle border border-line-default">
              <div className="flex flex-col pr-3">
                <div className="flex items-center gap-2">
                  <label className="font-bold text-ink-primary text-[15px] flex items-center gap-2">
                    <span className="w-1.5 h-3.5 bg-orange-500 rounded-full inline-block" />
                    <span>{t('generator.digitPosition')}</span>
                  </label>
                  <span className="text-[12px] px-2 py-0.5 rounded-full bg-surface-muted text-ink-base font-mono">
                    {effectiveDigitSlots.length === 0
                      ? t('generator.digitPosition.statusRandom')
                      : t('generator.digitPosition.statusFixed', { slots: effectiveDigitSlots.map((s) => s + 1).join(', ') })}
                  </span>
                </div>
                <span className="text-[12px] text-ink-muted mt-1">
                  {t('generator.digitPosition.inputDesc', { max: effectiveLength })}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  placeholder={t('generator.digitPosition.inputPlaceholder')}
                  value={digitSlotsInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    const nums = (val.match(/\d+/g) || [])
                      .map((n) => parseInt(n, 10))
                      .filter((n) => n >= 1 && n <= effectiveLength);
                    const unique = Array.from(new Set(nums)).map((n) => n - 1);
                    onUpdate({
                      digitSlotsInput: val,
                      selectedDigitSlots: unique.slice(0, effectiveMaxDigits)
                    });
                  }}
                  className="w-32 h-10 px-3 text-[14px] font-mono text-center bg-surface-input border border-line-strong rounded-lg text-ink-primary focus:outline-hidden focus:border-orange-500 dark:focus:border-orange-500 transition-colors shadow-2xs placeholder:text-ink-muted placeholder:font-sans placeholder:text-[13px]"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
