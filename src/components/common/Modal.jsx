import React, { useEffect } from 'react';
import { X } from 'lucide-react';

/**
 * 统一弹窗壳：遮罩（不遮挡自定义标题栏）+ ESC 关闭 + 标准头部 / 底部插槽。
 *
 * @param {object} props
 * @param {boolean} [props.isOpen=true]
 * @param {() => void} props.onClose
 * @param {React.ReactNode} [props.title] 默认头部标题
 * @param {React.ReactNode} [props.header] 自定义头部（传入后替代默认头部）
 * @param {React.ReactNode} [props.footer] 底部区域
 * @param {string} [props.zIndex='z-[100]']
 * @param {boolean} [props.closeOnBackdrop=false]
 * @param {boolean} [props.disableEsc=false]
 * @param {string} [props.widthClass='w-[480px] max-w-[90vw]']
 * @param {string} [props.className] 追加到面板容器
 * @param {string} [props.bodyClassName] 追加到内容区
 */
export default function Modal({
  isOpen = true,
  onClose,
  title,
  header,
  footer,
  zIndex = 'z-[100]',
  closeOnBackdrop = false,
  disableEsc = false,
  widthClass = 'w-[480px] max-w-[90vw]',
  className = '',
  bodyClassName = '',
  children
}) {
  useEffect(() => {
    if (!isOpen || disableEsc) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, disableEsc, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed top-8 inset-x-0 bottom-0 bg-backdrop ${zIndex} flex items-center justify-center backdrop-blur-sm select-none`}
      onMouseDown={closeOnBackdrop ? (e) => { if (e.target === e.currentTarget) onClose?.(); } : undefined}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`bg-surface-card border border-line-strong rounded-lg shadow-2xl ${widthClass} overflow-hidden flex flex-col ${className}`}
      >
        {header ?? (title !== undefined && (
          <div className="h-10 shrink-0 flex items-center justify-between px-4 bg-surface-subtle border-b border-line-default">
            <span className="font-bold text-[13px] text-ink-base">{title}</span>
            <button type="button" onClick={onClose} className="text-ink-muted hover:text-ink-primary transition-colors cursor-pointer">
              <X size={16} />
            </button>
          </div>
        ))}
        <div className={`min-h-0 ${bodyClassName}`}>{children}</div>
        {footer && (
          <div className="shrink-0 px-4 py-3 bg-surface-subtle border-t border-line-default flex justify-end gap-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
