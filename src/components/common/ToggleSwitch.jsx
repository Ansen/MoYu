import React from 'react';

/**
 * 语义化开关。传入 label 时渲染为整行（图标 + 文案 + 开关），否则仅渲染开关本体。
 *
 * @param {object} props
 * @param {boolean} props.checked
 * @param {(next: boolean) => void} props.onChange
 * @param {React.ReactNode} [props.label]
 * @param {React.ElementType} [props.icon] lucide 图标组件
 * @param {string} [props.title]
 * @param {boolean} [props.disabled=false]
 */
export default function ToggleSwitch({ checked, onChange, label, icon: Icon, title, disabled = false }) {
  const switchEl = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`h-5 w-9 shrink-0 rounded-full transition-colors relative cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${checked ? 'bg-indigo-600' : 'bg-surface-active'}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform shadow-xs ${checked ? 'translate-x-4' : 'translate-x-0'}`}
      />
    </button>
  );

  if (label === undefined) return switchEl;

  return (
    <div
      className="flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-surface-hover transition-colors"
      title={title}
    >
      <div className="flex items-center gap-2">
        {Icon && <Icon size={14} className={checked ? 'text-indigo-600 dark:text-indigo-400 shrink-0' : 'text-ink-muted shrink-0'} />}
        <span className="text-[13px] text-ink-primary font-medium">{label}</span>
      </div>
      {switchEl}
    </div>
  );
}
