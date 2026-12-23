import React from 'react';
import { Folder, BookOpen, FileText, X } from 'lucide-react';
import { useI18n } from '../../i18n';

/**
 * 最近打开的文件/文件夹卡片（首页与书库共用单一模板）。
 */
export default function RecentFileItem({ item, onClick, onRemove, styleVariant = 'home' }) {
  const { t } = useI18n();
  const isHome = styleVariant === 'home';
  const isFolder = item.type === 'folder';
  const isEpub =
    item.type === 'epub' ||
    Boolean(item.name && item.name.toLowerCase().endsWith('.epub')) ||
    Boolean(item.path && item.path.toLowerCase().endsWith('.epub'));

  const iconSize = isHome ? 22 : 20;
  let Icon = FileText;
  let bgClass = 'bg-blue-50 dark:bg-blue-500/10 text-blue-500 dark:text-blue-400';
  if (isFolder) {
    Icon = Folder;
    bgClass = 'bg-amber-50 dark:bg-amber-500/10 text-amber-500 dark:text-amber-400';
  } else if (isEpub) {
    Icon = BookOpen;
    bgClass = 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-500 dark:text-indigo-400';
  }

  let progressText = item.path;
  let hasProgress = false;
  if (isFolder && typeof item.lastSiblingIndex === 'number') {
    const rawName = item.lastSiblingName ? item.lastSiblingName.replace(/[\r\n\t]+/g, ' ').trim() : '';
    const name = rawName || t('recent.fileIndex', { index: item.lastSiblingIndex + 1 });
    progressText = t('recent.lastPosition', { position: name });
    hasProgress = true;
  } else if (typeof item.lastChapterIndex === 'number') {
    const rawLabel = item.lastChapterLabel ? item.lastChapterLabel.replace(/[\r\n\t]+/g, ' ').trim() : '';
    const label = rawLabel || t('recent.chapterIndex', { index: item.lastChapterIndex + 1 });
    progressText = t('recent.lastPosition', { position: label });
    hasProgress = true;
  }

  const pathLine = t('recent.path', { path: item.path });
  const tooltipText = hasProgress ? `${item.name}\n${progressText}\n${pathLine}` : `${item.name}\n${pathLine}`;

  return (
    <div
      className={`group relative flex items-center bg-surface-card rounded-xl border border-line-default hover:border-indigo-300 dark:hover:border-indigo-600 hover:bg-surface-hover transition-all ${
        isHome ? 'shadow-xs hover:shadow' : 'hover:shadow-md'
      }`}
    >
      <button
        type="button"
        onClick={onClick}
        title={tooltipText}
        className={`flex items-center gap-3.5 flex-1 min-w-0 p-3.5 text-left cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-indigo-500 ${
          onRemove ? 'pr-11' : ''
        }`}
      >
        <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${bgClass}`}>
          <Icon size={iconSize} strokeWidth={1.8} />
        </div>
        <div className="flex-1 min-w-0 overflow-hidden">
          <h3
            className={`${isHome ? 'text-sm font-medium' : 'text-[13px] font-semibold'} text-ink-primary truncate`}
            title={item.name}
          >
            {item.name}
          </h3>
          <p
            className={`text-[11px] truncate mt-0.5 ${
              hasProgress ? 'text-indigo-500 dark:text-indigo-400 font-medium' : 'text-ink-muted'
            }`}
          >
            {progressText}
          </p>
        </div>
      </button>
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(e, item.path);
          }}
          aria-label={t('home.recent.clear')}
          className="absolute right-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1.5 text-ink-muted hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-md transition-all z-10 cursor-pointer"
          title={t('home.recent.clear')}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
