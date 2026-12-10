import React, { useState, useRef, useEffect } from 'react';
import { useI18n } from '../../i18n';
import { useTheme } from '../../theme';
import DropdownMenu from '../common/DropdownMenu';
import { Sun, Moon, Monitor, Languages, Type, Settings, Info, Check, BookOpen, Minus, Square, Copy, X as CloseIcon, ChevronDown, Sparkles, Folder, FileText } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createWindowMaximizedMonitor, toggleMainWindowMaximize } from '../../utils/windowStatePrefs';

export default function Titlebar({ openSettings, openHelp, openAbout, activeDoc }) {
  const [activeMenu, setActiveMenu] = useState(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const menubarRef = useRef(null);
  const menuTimeoutRef = useRef(null);
  const toggleBusyRef = useRef(false);
  const monitorRef = useRef(null);
  const { t, langSetting, setLangSetting } = useI18n();
  const { theme, setTheme } = useTheme();

  const handleMenuMouseEnter = () => {
    if (menuTimeoutRef.current) {
      clearTimeout(menuTimeoutRef.current);
      menuTimeoutRef.current = null;
    }
  };

  const handleMenuMouseLeave = () => {
    if (menuTimeoutRef.current) clearTimeout(menuTimeoutRef.current);
    menuTimeoutRef.current = setTimeout(() => {
      setActiveMenu(null);
    }, 250);
  };

  // 组件卸载时清理定时器
  useEffect(() => {
    return () => {
      if (menuTimeoutRef.current) clearTimeout(menuTimeoutRef.current);
    };
  }, []);

  // 监听窗口最大化状态（使用权威判定 + StrictMode 竞态防护 + 请求序号防乱序）
  useEffect(() => {
    let win = null;
    try {
      win = getCurrentWindow();
    } catch {
      // 容错: 非原生 Tauri 窗口运行环境
    }

    const monitor = createWindowMaximizedMonitor({
      win,
      onMaximizedChange: setIsMaximized,
      debounceMs: 50,
    });
    monitorRef.current = monitor;
    monitor.start();

    return () => {
      monitor.stop();
      if (monitorRef.current === monitor) {
        monitorRef.current = null;
      }
    };
  }, []);

  const handleToggleMaximize = async () => {
    if (toggleBusyRef.current) return;
    toggleBusyRef.current = true;
    try {
      let win = null;
      try {
        win = getCurrentWindow();
      } catch {
        win = null;
      }
      const next = await toggleMainWindowMaximize({ win });
      if (typeof next === 'boolean') {
        if (monitorRef.current) {
          monitorRef.current.applyAuthoritativeState(next);
        } else {
          setIsMaximized(next);
        }
      }
    } catch {
      // 忽略窗口控制异常
    } finally {
      toggleBusyRef.current = false;
    }
  };

  // 点击外部关闭菜单
  useEffect(() => {
    function handleClickOutside(e) {
      if (menubarRef.current && !menubarRef.current.contains(e.target)) {
        setActiveMenu(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (id) => {
    if (id === 'settings') openSettings();
    else if (id === 'theme-system') setTheme('system');
    else if (id === 'theme-light') setTheme('light');
    else if (id === 'theme-dark') setTheme('dark');
    else if (langSetting && id === 'lang-system') setLangSetting('system');
    else if (langSetting && id === 'lang-zh') setLangSetting('zh');
    else if (langSetting && id === 'lang-en') setLangSetting('en');
    else if (id === 'guide') openHelp();
    else if (id === 'about') openAbout();
  };

  const appMenuItems = [
    { id: 'settings', icon: Settings, label: t('menu.settings.prefs') },
    { type: 'divider' },
    { 
      id: 'theme', 
      icon: Sun, 
      label: t('menu.view'), 
      submenuItems: [
        { id: 'theme-system', icon: Monitor, label: t('menu.view.system'), checked: theme === 'system', checkIcon: Check },
        { type: 'divider' },
        { id: 'theme-light', icon: Sun, label: t('menu.view.light'), checked: theme === 'light', checkIcon: Check },
        { id: 'theme-dark', icon: Moon, label: t('menu.view.dark'), checked: theme === 'dark', checkIcon: Check },
      ]
    },
    { 
      id: 'lang', 
      icon: Languages, 
      label: t('menu.language'), 
      submenuItems: [
        { id: 'lang-system', icon: Monitor, label: t('menu.language.system'), checked: langSetting === 'system', checkIcon: Check },
        { type: 'divider' },
        { id: 'lang-zh', icon: Type, label: t('menu.language.zh'), checked: langSetting === 'zh', checkIcon: Check },
        { id: 'lang-en', icon: Languages, label: t('menu.language.en'), checked: langSetting === 'en', checkIcon: Check },
      ]
    },
    { type: 'divider' },
    { id: 'guide', icon: BookOpen, label: t('menu.help.guide') },
    { id: 'about', icon: Info, label: t('menu.help.about') }
  ];

  return (
    <div className="flex flex-col bg-surface-app border-b border-line-default shrink-0 select-none relative z-[10010]">
      
      {/* 菜单栏 (Menubar) */}
      <div 
        className="h-8 flex items-center pl-2 text-[13px] font-medium text-ink-base relative" 
        ref={menubarRef} 
        data-tauri-drag-region
      >
        
        {/* App Brand Menu: [logo] 摩语 ▾ */}
        <div 
          className="relative shrink-0"
          onMouseEnter={handleMenuMouseEnter}
          onMouseLeave={handleMenuMouseLeave}
        >
          <button 
            onClick={() => setActiveMenu(activeMenu === 'app' ? null : 'app')} 
            className={`px-2 py-1 rounded flex items-center gap-1.5 transition-colors ${activeMenu === 'app' ? 'bg-surface-active text-ink-primary' : 'hover:bg-surface-hover'}`}
          >
            <img src="/logo-sm.png" className="w-4 h-4 object-contain" alt="MoYu" />
            <span className="font-bold text-ink-primary tracking-wide">{t('app.name')}</span>
            <ChevronDown size={13} className="text-ink-muted" />
          </button>

          <DropdownMenu 
            isOpen={activeMenu === 'app'}
            items={appMenuItems}
            onSelect={handleSelect}
            onClose={() => setActiveMenu(null)}
          />
        </div>
        
        {/* Center Document Title / Drag Region with Strict Overflow Protection */}
        <div 
          className="flex-1 h-full flex items-center justify-center min-w-0 px-2 sm:px-4 overflow-hidden" 
          data-tauri-drag-region
          title={
            activeDoc
              ? [
                  activeDoc.folderName ? `${activeDoc.folderName} /` : '',
                  activeDoc.name,
                  activeDoc.currentChapterLabel ? `· ${activeDoc.currentChapterLabel}` : ''
                ].filter(Boolean).join(' ')
              : undefined
          }
        >
          {activeDoc && (
            <div 
              className="flex items-center gap-1.5 text-[12px] text-ink-secondary font-medium min-w-0 max-w-full select-none pointer-events-none animate-in fade-in duration-150"
            >
              {activeDoc.isGenerated ? (
                <Sparkles size={13} className="text-orange-500 shrink-0" />
              ) : activeDoc.type === 'epub' ? (
                <BookOpen size={13} className="text-indigo-500 shrink-0" />
              ) : activeDoc.isFolder ? (
                <Folder size={13} className="text-amber-500 shrink-0" />
              ) : (
                <FileText size={13} className="text-blue-500 shrink-0" />
              )}
              
              {activeDoc.isFolder && activeDoc.folderName && (
                <>
                  <span className="truncate max-w-[120px] shrink min-w-0 opacity-75">
                    {activeDoc.folderName}
                  </span>
                  <span className="text-ink-muted shrink-0">/</span>
                </>
              )}
              
              <span className="text-ink-base truncate font-semibold shrink min-w-0">
                {activeDoc.name}
              </span>

              {activeDoc.currentChapterLabel && activeDoc.type === 'epub' && (
                <>
                  <span className="text-ink-muted shrink-0">·</span>
                  <span className="truncate max-w-[140px] text-ink-secondary font-normal shrink min-w-0">
                    {activeDoc.currentChapterLabel}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Window Controls (Custom Native Titlebar): Protected with shrink-0 */}
        <div className="flex h-full items-center shrink-0">
          <button 
            onClick={() => {
              try {
                Promise.resolve(getCurrentWindow().minimize()).catch(() => {});
              } catch {}
            }}
            className="h-full px-3.5 hover:bg-surface-active transition-colors flex items-center justify-center text-ink-secondary"
          >
            <Minus size={14} />
          </button>
          <button 
            onClick={handleToggleMaximize}
            className="h-full px-3.5 hover:bg-surface-active transition-colors flex items-center justify-center text-ink-secondary"
            title={isMaximized ? t('titlebar.restore') : t('titlebar.maximize')}
          >
            {isMaximized ? <Copy size={13} strokeWidth={2.5} /> : <Square size={13} strokeWidth={2.5} />}
          </button>
          <button 
            onClick={() => {
              try {
                window.dispatchEvent(new Event('moyu:before-close'));
              } catch {}
              try {
                Promise.resolve(getCurrentWindow().close()).catch(() => {});
              } catch {}
            }}
            className="h-full px-4 hover:bg-red-500 hover:text-white transition-colors flex items-center justify-center text-ink-secondary"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
