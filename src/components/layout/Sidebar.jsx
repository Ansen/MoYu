import React, { useState, useEffect } from 'react';
import { Languages, Library, PanelLeftClose, PanelLeft, Home } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useResizable } from '../../hooks/useResizable';

export default function Sidebar({ currentView, setView, openAbout }) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [version, setVersion] = useState(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '');
  const { width: sidebarWidth, startResizing } = useResizable(224, 140, 400);
  const { t } = useI18n();

  useEffect(() => {
    // 构建期已注入 __APP_VERSION__，仅在缺失时延迟加载 Tauri API 回退查询，避免启动期多余 IPC
    if (version) return;
    import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then(v => setVersion('v' + v))
      .catch(() => {});
  }, [version]);

  const menuItems = [
    { id: 'home', icon: <Home size={20} strokeWidth={2} />, label: t('sidebar.home') },
    { id: 'translator', icon: <Languages size={20} strokeWidth={2} />, label: t('sidebar.translator') },
    { id: 'library', icon: <Library size={20} strokeWidth={2} />, label: t('sidebar.library') },
  ];

  return (
    <div 
      style={{ width: isCollapsed ? 56 : sidebarWidth }}
      className={`h-full bg-surface-chrome border-r border-line-default flex flex-col shrink-0 select-none relative ${isCollapsed ? 'transition-[width] duration-300' : ''}`}
    >
      <div className="h-10 flex items-center justify-between px-3 border-b border-transparent">
        {!isCollapsed && (
          <span className="text-xs font-bold text-ink-secondary uppercase tracking-widest pl-1">{t('sidebar.explorer')}</span>
        )}
        <button 
          onClick={() => setIsCollapsed(!isCollapsed)}
          className={`p-1.5 rounded-md hover:bg-surface-hover text-ink-secondary transition-colors ${isCollapsed ? 'mx-auto' : ''}`}
          title={isCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
        >
          {isCollapsed ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto mt-2">
        {menuItems.map((item) => {
          const isActive = currentView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setView(item.id)}
              className={`w-full flex items-center h-9 transition-colors ${
                isActive 
                  ? 'bg-indigo-50/80 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-400 font-semibold relative' 
                  : 'text-ink-secondary hover:bg-surface-hover hover:text-ink-primary'
              } ${isCollapsed ? 'justify-center px-0' : 'px-4 gap-3'}`}
              title={isCollapsed ? item.label : undefined}
            >
              {isActive && !isCollapsed && <div className="absolute left-0 top-0 bottom-0 w-1 bg-indigo-400"></div>}
              {item.icon}
              {!isCollapsed && <span className="text-sm font-medium">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {/* Sidebar Footer: Version Badge */}
      <div className="p-2 border-t border-line-subtle flex items-center justify-center shrink-0">
        {isCollapsed ? (
          <button 
            onClick={openAbout}
            className="text-[10px] font-mono text-ink-muted hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
            title={t('menu.help.about')}
          >
            {version ? version.replace(/\.\d+$/, '') : ''}
          </button>
        ) : (
          <button 
            onClick={openAbout}
            className="w-full py-1 rounded-md hover:bg-surface-hover transition-colors flex items-center justify-between px-2 text-[11px] font-mono text-ink-muted hover:text-indigo-600 dark:hover:text-indigo-400 group"
            title={t('menu.help.about')}
          >
            <span>MoYu</span>
            <span className="font-semibold">{version}</span>
          </button>
        )}
      </div>

      {/* Resizer Handle */}
      {!isCollapsed && (
        <div 
          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-indigo-500/30 transition-colors z-10 translate-x-1/2"
          onMouseDown={startResizing}
        ></div>
      )}
    </div>
  );
}
