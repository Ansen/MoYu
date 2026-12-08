import React from 'react';

/**
 * 紧贴顶栏下沿的极简扁平报头/报尾进度指示条
 * - 与顶部工具栏按钮、左下角状态胶囊保持一致的 1px 细边框与 rounded-lg 工程风
 * - 居中悬浮于正文最顶部（压在列号栏上方，既完全遮住底下小列号又绝不遮挡正文数字）
 * - 报头逐字着色复用正文高亮 CSS 变量 (--morse-active-* / --morse-played-*)，天然适配亮/暗主题
 */
export default function MarkerProgressOverlay({ activeMarker, isPaused = false, visible = true }) {
  if (!visible || !activeMarker) return null;

  const isPrefix = activeMarker.type === 'prefix';
  const chars = Array.isArray(activeMarker.chars) && activeMarker.chars.length > 0
    ? activeMarker.chars
    : Array.from(activeMarker.text || '');
  const activeIndex = typeof activeMarker.charIndex === 'number' ? activeMarker.charIndex : 0;

  const barThemeClass = isPrefix
    ? 'border-indigo-300 dark:border-indigo-800/90 bg-indigo-50/95 dark:bg-[#181a24]'
    : 'border-emerald-300 dark:border-emerald-800/90 bg-emerald-50/95 dark:bg-[#15201b]';

  return (
    <div
      className="absolute inset-x-0 top-1.5 z-30 pointer-events-none flex justify-center px-4 select-none"
      aria-live="polite"
    >
      <div
        className={`inline-flex items-center justify-center flex-wrap gap-1.5 px-3.5 py-1 rounded-lg border shadow-xs font-mono text-xl font-bold transition-opacity duration-150 ${barThemeClass} ${
          isPaused ? 'opacity-60' : 'opacity-100'
        }`}
      >
        {chars.map((ch, idx) => {
          if (ch === ' ') {
            return <span key={`gap-${idx}`} className="w-2.5" aria-hidden="true" />;
          }

          const isCurrent = idx === activeIndex;
          const isDone = idx < activeIndex;

          if (isPrefix) {
            const style = isCurrent
              ? {
                  backgroundColor: 'var(--morse-active-bg)',
                  color: 'var(--morse-active-color)'
                }
              : isDone
                ? {
                    backgroundColor: 'var(--morse-played-bg)',
                    color: 'var(--morse-played-color)'
                  }
                : undefined;

            return (
              <span
                key={`${ch}-${idx}`}
                style={style}
                className={`min-w-[1.85rem] h-7 px-1.5 rounded-md flex items-center justify-center leading-none transition-colors duration-100 ${
                  !isCurrent && !isDone ? 'text-slate-400 dark:text-slate-500' : ''
                }`}
              >
                {ch}
              </span>
            );
          }

          let suffixClass = 'text-slate-400 dark:text-slate-500';
          if (isCurrent) {
            suffixClass = 'bg-emerald-600 dark:bg-emerald-500 text-white';
          } else if (isDone) {
            suffixClass = 'bg-emerald-500/16 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300';
          }

          return (
            <span
              key={`${ch}-${idx}`}
              className={`min-w-[1.85rem] h-7 px-1.5 rounded-md flex items-center justify-center leading-none transition-colors duration-100 ${suffixClass}`}
            >
              {ch}
            </span>
          );
        })}
      </div>
    </div>
  );
}
