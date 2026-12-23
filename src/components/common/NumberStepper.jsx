import React from 'react';
import { Minus, Plus } from 'lucide-react';

/**
 * 数值步进器：[-] 输入框 [+]，支持滚轮微调与范围钳位。
 *
 * @param {object} props
 * @param {number} props.value
 * @param {(next: number) => void} props.onChange 始终传入已钳位的数值
 * @param {number} props.min
 * @param {number} props.max
 * @param {number} [props.step=1] 按钮 / 滚轮步长
 * @param {number} [props.fallback] 输入框内容非法（非数字）时使用的回退值；缺省则忽略非法输入
 * @param {string} [props.decTitle]
 * @param {string} [props.incTitle]
 * @param {boolean} [props.disabled=false]
 * @param {string} [props.className] 外层容器附加类（可覆盖高度等）
 * @param {string} [props.inputClassName='w-7'] 输入框宽度类
 */
export default function NumberStepper({
  value,
  onChange,
  min,
  max,
  step = 1,
  fallback,
  decTitle,
  incTitle,
  disabled = false,
  className = 'h-8',
  inputClassName = 'w-7'
}) {
  const current = Math.round(Number(value) || 0);
  const clamp = (n) => Math.max(min, Math.min(max, n));
  const commit = (n) => onChange(clamp(n));
  const buttonCls = 'w-6 h-full flex items-center justify-center text-ink-secondary hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-surface-hover transition-colors cursor-pointer select-none active:bg-surface-active disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <div className={`flex items-center bg-surface-elevated border border-line-strong rounded-lg overflow-hidden shadow-2xs ${className}`}>
      <button type="button" disabled={disabled} onClick={() => commit(current - step)} className={buttonCls} title={decTitle} aria-label={decTitle || 'Decrease'}>
        <Minus size={12} className="stroke-[2.5]" />
      </button>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={current}
        onWheel={(e) => {
          e.currentTarget.blur();
          commit(e.deltaY < 0 ? current + step : current - step);
        }}
        onChange={(e) => {
          const num = Number(e.target.value);
          if (Number.isFinite(num) && e.target.value !== '') {
            commit(num);
          } else if (fallback !== undefined) {
            commit(fallback);
          }
        }}
        className={`${inputClassName} text-[13.5px] font-bold font-mono tabular-nums text-center bg-transparent focus:outline-hidden text-ink-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none p-0 select-none disabled:opacity-50`}
      />
      <button type="button" disabled={disabled} onClick={() => commit(current + step)} className={buttonCls} title={incTitle} aria-label={incTitle || 'Increase'}>
        <Plus size={12} className="stroke-[2.5]" />
      </button>
    </div>
  );
}
