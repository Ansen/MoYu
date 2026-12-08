import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { invoke } from '@tauri-apps/api/core';
import Titlebar from './components/layout/Titlebar';
import Sidebar from './components/layout/Sidebar';
import HomeView from './views/Home';
import { useEbook } from './hooks/useEbook';
import { useI18n } from './i18n';

const loadTranslatorView = () => import('./views/Translator');
const loadLibraryView = () => import('./views/Library');

const TranslatorView = lazy(loadTranslatorView);
const LibraryView = lazy(loadLibraryView);
const SettingsModal = lazy(() => import('./components/SettingsModal'));
const HelpModal = lazy(() => import('./components/HelpModal'));
const AboutModal = lazy(() => import('./components/AboutModal'));

function getInitialTheme() {
  try {
    return localStorage.getItem('theme') || 'system';
  } catch {
    return 'system';
  }
}

function getInitialView() {
  try {
    const startupBehavior = localStorage.getItem('pref_startup') || 'restore';
    if (startupBehavior === 'restore') {
      const lastView = localStorage.getItem('moyu_last_view');
      if (lastView && ['home', 'translator', 'library'].includes(lastView)) {
        return lastView;
      }
    }
  } catch {
    // 忽略存储异常
  }
  return 'home';
}

function resolveIsDark(targetTheme) {
  if (targetTheme === 'system') {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return targetTheme === 'dark';
}

function App() {
  const [currentView, setView] = useState(getInitialView);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [theme, setTheme] = useState(getInitialTheme);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateInstallState, setUpdateInstallState] = useState('idle'); // idle, installing, error
  const [updateProgress, setUpdateProgress] = useState(null);
  const { t } = useI18n();

  // Lift ebook state up to share between Home and Library
  const ebook = useEbook();

  // 开发者调试工具快捷键 (仅在开发环境中允许 F12 / Ctrl+Shift+I 唤出；正式版本全局拦截并禁用 F12 避免调出控制台)
  useEffect(() => {
    const handleKeyDown = (e) => {
      const key = e.key.toLowerCase();
      if (
        e.key === 'F12' || 
        (e.ctrlKey && e.shiftKey && key === 'i') ||
        (e.metaKey && e.altKey && (key === 'i' || e.code === 'KeyI')) ||
        (e.ctrlKey && e.shiftKey && e.altKey && key === 'd')
      ) {
        e.preventDefault();
        if (import.meta.env.DEV) {
          invoke('toggle_devtools').catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    // Check if it's the very first time launch
    const hasSeenGuide = localStorage.getItem('moyu_has_seen_guide');
    if (!hasSeenGuide) {
      // First launch onboarding: open Help modal directly
      setIsHelpModalOpen(true);
      localStorage.setItem('moyu_has_seen_guide', 'true');
    }

    // Silent update check
    const updateTimer = setTimeout(() => {
      import('./utils/updater')
        .then(({ checkForUpdates }) => checkForUpdates())
        .then(({ hasUpdate, updateInfo }) => {
          if (hasUpdate) {
            setUpdateInfo(updateInfo);
          }
        })
        .catch(() => {});
    }, 2000); // Wait 2s to not block startup
    return () => clearTimeout(updateTimer);
  }, []);

  // Save current view on change
  useEffect(() => {
    localStorage.setItem('moyu_last_view', currentView);
  }, [currentView]);

  const mainRef = useRef(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  // Apply theme to document root element
  const applyDocumentTheme = (targetTheme) => {
    const root = window.document.documentElement;
    const isDark = resolveIsDark(targetTheme);

    if (isDark) {
      root.classList.remove('light');
      root.classList.add('dark');
      root.style.backgroundColor = '#1e1e1e';
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
      root.style.backgroundColor = '#ffffff';
    }
  };

  // 首帧挂载后立即通过 DWM Cloak 唤醒 WebView2 GPU 合成首帧，确认绘制完成即瞬时揭开
  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      return;
    }

    let cancelled = false;
    let rafId = null;
    let raceTimer = null;
    let prefetchTimer = null;
    let mainWaitTimer = null;
    let mainObserver = null;

    const waitPaintFrames = (frameCount) =>
      new Promise((resolve) => {
        let remaining = frameCount;
        const step = () => {
          if (cancelled) {
            resolve();
            return;
          }
          remaining -= 1;
          if (remaining <= 0) {
            resolve();
          } else {
            rafId = requestAnimationFrame(step);
          }
        };
        rafId = requestAnimationFrame(step);
      });

    const waitForMainContent = () =>
      new Promise((resolve) => {
        const container = mainRef.current;
        if (
          !container ||
          container.childElementCount > 0 ||
          typeof MutationObserver === 'undefined'
        ) {
          resolve();
          return;
        }
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          if (mainObserver) {
            mainObserver.disconnect();
            mainObserver = null;
          }
          if (mainWaitTimer !== null) {
            clearTimeout(mainWaitTimer);
            mainWaitTimer = null;
          }
          resolve();
        };
        mainObserver = new MutationObserver(() => {
          if (container.childElementCount > 0) {
            done();
          }
        });
        mainObserver.observe(container, { childList: true });
        mainWaitTimer = setTimeout(done, 150);
      });

    const revealWithCompositorWarmup = async () => {
      // 若启动恢复到非首页视图，等待目标懒加载视图真实挂载提交 DOM 后再显窗，确保主内容区零空帧
      const initialView = getInitialView();
      if (initialView === 'translator') {
        await loadTranslatorView();
        if (cancelled) return;
        await waitForMainContent();
      } else if (initialView === 'library') {
        await loadLibraryView();
        if (cancelled) return;
        await waitForMainContent();
      }
      if (cancelled) return;

      // 强制同步刷新一次布局，确保首帧样式已计算
      void document.documentElement.offsetHeight;

      const isDark = resolveIsDark(themeRef.current);
      try {
        await invoke('show_main_window', { isDark });
        if (cancelled) return;
        try {
          await Promise.race([
            waitPaintFrames(2),
            new Promise((resolve) => {
              raceTimer = setTimeout(resolve, 80);
            }),
          ]);
        } finally {
          if (raceTimer !== null) {
            clearTimeout(raceTimer);
            raceTimer = null;
          }
        }
        if (!cancelled) {
          await invoke('uncloak_main_window');
          // 窗口可见后空闲预热其余子视图，兼顾冷启动速度与切换即时感
          prefetchTimer = setTimeout(() => {
            loadTranslatorView().catch(() => {});
            loadLibraryView().catch(() => {});
          }, 1200);
        }
      } catch {
        // 忽略窗口控制异常，后端设有兜底解封超时
      }
    };

    revealWithCompositorWarmup();

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (raceTimer !== null) clearTimeout(raceTimer);
      if (prefetchTimer !== null) clearTimeout(prefetchTimer);
      if (mainWaitTimer !== null) clearTimeout(mainWaitTimer);
      if (mainObserver) {
        mainObserver.disconnect();
        mainObserver = null;
      }
    };
  }, []);

  // 1. Sync theme changes to DOM and persistence
  useEffect(() => {
    applyDocumentTheme(theme);

    if (theme !== 'system') {
      localStorage.setItem('theme', theme);
    } else {
      localStorage.removeItem('theme');
    }
  }, [theme]);

  // 2. Listen for OS theme changes (only active when current setting is 'system')
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = () => {
      if (themeRef.current === 'system') {
        applyDocumentTheme('system');
      }
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleSystemThemeChange);
      return () => mediaQuery.removeEventListener('change', handleSystemThemeChange);
    } else {
      mediaQuery.addListener(handleSystemThemeChange);
      return () => mediaQuery.removeListener(handleSystemThemeChange);
    }
  }, []);

  // Disable default document scrolling to make it feel like an app
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-white dark:bg-[#1e1e1e] transition-colors select-none text-slate-800 dark:text-slate-200">
      <Titlebar 
        theme={theme} 
        setTheme={setTheme} 
        openSettings={() => setSettingsOpen(true)}
        openHelp={() => setIsHelpModalOpen(true)}
        openAbout={() => setIsAboutOpen(true)}
        activeDoc={ebook.bookData}
      />
      
      <div className="flex flex-1 min-h-0">
        <Sidebar currentView={currentView} setView={setView} openAbout={() => setIsAboutOpen(true)} />
        
        <main ref={mainRef} className="flex-1 relative overflow-hidden bg-white dark:bg-[#1e1e1e]">
          {currentView === 'home' && (
            <HomeView 
              setView={setView} 
              recentFiles={ebook.recentFiles} 
              openFileProgrammatically={ebook.openFileProgrammatically} 
            />
          )}
          <Suspense fallback={null}>
            {currentView === 'translator' && <TranslatorView />}
            {currentView === 'library' && <LibraryView ebook={ebook} />}
          </Suspense>
        </main>
      </div>

      <Suspense fallback={null}>
        {settingsOpen && (
          <SettingsModal 
            isOpen={settingsOpen} 
            onClose={() => setSettingsOpen(false)} 
          />
        )}
        {isHelpModalOpen && (
          <HelpModal 
            isOpen={isHelpModalOpen} 
            onClose={() => setIsHelpModalOpen(false)} 
          />
        )}
        {isAboutOpen && (
          <AboutModal 
            isOpen={isAboutOpen} 
            onClose={() => setIsAboutOpen(false)} 
            onUpdateFound={(info) => {
              setUpdateInfo(info);
              setUpdateInstallState('idle');
              setUpdateProgress(null);
              setIsAboutOpen(false);
            }}
          />
        )}
      </Suspense>
      
      {/* Unified Bottom-Right Update Banner */}
      {updateInfo && (
        <div className="fixed bottom-6 right-6 z-[10000] bg-white dark:bg-[#252525] shadow-2xl rounded-2xl border border-indigo-100 dark:border-indigo-900/50 p-4 animate-in slide-in-from-bottom-5 fade-in duration-300 w-84 max-w-[90vw]">
          <div className="flex justify-between items-start mb-2">
            <h3 className="font-bold text-indigo-600 dark:text-indigo-400 text-sm flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
              </span>
              {t('update.available')} (v{updateInfo.version})
            </h3>
            {updateInstallState !== 'installing' && (
              <button
                type="button"
                onClick={() => {
                  setUpdateInfo(null);
                  setUpdateInstallState('idle');
                  setUpdateProgress(null);
                }}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            )}
          </div>
          
          {/* Release Notes Preview */}
          {(updateInfo.body || updateInfo.notes) && (
            <div className="my-2 p-2.5 bg-slate-50 dark:bg-[#1a1a1a] rounded-lg border border-slate-100 dark:border-[#333333] max-h-36 overflow-y-auto custom-scrollbar text-[12px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
              {updateInfo.body || updateInfo.notes}
            </div>
          )}

          {updateInstallState === 'installing' ? (
            <div className="mt-3 flex flex-col items-center space-y-2 p-2.5 bg-indigo-50/80 dark:bg-indigo-900/20 rounded-xl border border-indigo-100 dark:border-indigo-800/30">
              <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                {t('update.downloading')}
              </p>
              {updateProgress && updateProgress.total > 0 && (
                <div className="w-full">
                  <div className="w-full bg-indigo-200 dark:bg-indigo-900 rounded-full h-1.5 mb-1">
                    <div
                      className="bg-indigo-600 h-1.5 rounded-full transition-all duration-150"
                      style={{ width: `${Math.min(100, Math.round((updateProgress.downloaded / updateProgress.total) * 100))}%` }}
                    ></div>
                  </div>
                  <p className="text-[10px] text-center text-indigo-500 font-mono tabular-nums">
                    {Math.round((updateProgress.downloaded / 1024 / 1024) * 10) / 10} MB / {Math.round((updateProgress.total / 1024 / 1024) * 10) / 10} MB
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-1.5">
              <button
                type="button"
                onClick={async () => {
                  setUpdateInstallState('installing');
                  setUpdateProgress(null);
                  try {
                    const { installUpdate } = await import('./utils/updater');
                    await installUpdate(updateInfo, (downloaded, total) => {
                      setUpdateProgress({ downloaded, total });
                    });
                  } catch {
                    setUpdateInstallState('error');
                  }
                }}
                className="w-full px-3 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors text-center shadow-xs cursor-pointer"
              >
                {t('update.install.restart')}
              </button>
              {updateInstallState === 'error' && (
                <p className="text-[11px] text-center text-rose-500 font-medium">{t('update.failed')}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
