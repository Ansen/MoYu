import React, { useEffect, useState } from 'react';
import { X, Mail, Globe, Info, Smartphone } from 'lucide-react';
import { getVersion } from '@tauri-apps/api/app';
import { checkForUpdates } from '../utils/updater';
import { useI18n } from '../i18n';
import { handleDevtoolsEasterEgg } from '../utils/easterEgg';
import miniProgramQr from '../assets/morse-miniprogram-qrcode.jpg';

const GithubIcon = ({ size = 16, className = "" }) => (
  <svg 
    width={size} 
    height={size} 
    viewBox="0 0 24 24" 
    fill="none" 
    stroke="currentColor" 
    strokeWidth="2" 
    strokeLinecap="round" 
    strokeLinejoin="round" 
    className={className}
  >
    <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
    <path d="M9 18c-4.51 2-5-2-7-2" />
  </svg>
);

export default function AboutModal({ isOpen, onClose, onUpdateFound }) {
  const [version, setVersion] = useState(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'v...');
  const { t } = useI18n();
  const [updateStatus, setUpdateStatus] = useState('idle'); // idle, checking, uptodate, error

  useEffect(() => {
    try {
      getVersion().then(v => setVersion('v' + v)).catch(() => {});
    } catch {}
  }, []);

  const handleCheckUpdate = async () => {
    try {
      setUpdateStatus('checking');
      const { hasUpdate, updateInfo } = await checkForUpdates();
      if (hasUpdate && updateInfo) {
        setUpdateStatus('idle');
        if (onUpdateFound) {
          onUpdateFound(updateInfo);
        }
      } else {
        setUpdateStatus('uptodate');
      }
    } catch {
      setUpdateStatus('error');
    }
  };

  // ESC key to close
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed top-8 inset-x-0 bottom-0 z-[9999] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      ></div>

      {/* Modal Content */}
      <div className="relative w-full max-w-[420px] max-h-[calc(100vh-3rem)] flex flex-col bg-white dark:bg-[#1a1a1a] rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200 border border-slate-200 dark:border-[#333333]">
        
        {/* Header Background */}
        <div className="h-20 shrink-0 bg-gradient-to-br from-indigo-600 to-slate-900 relative flex items-center justify-center gap-2.5 select-none cursor-default">
          <img 
            src="/logo.png" 
            className="w-9 h-9 object-contain drop-shadow-md cursor-default" 
            alt="MoYu Logo"
            onClick={handleDevtoolsEasterEgg}
          />
          <h1 
            className="text-xl font-extrabold text-white tracking-wider drop-shadow-md z-10 cursor-default"
            onClick={handleDevtoolsEasterEgg}
          >
            MoYu 摩语
          </h1>
          <button 
            type="button"
            onClick={onClose}
            className="absolute top-2.5 right-2.5 p-1.5 rounded-full bg-black/20 text-white/80 hover:bg-black/40 hover:text-white transition-colors z-20 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 overflow-y-auto custom-scrollbar">
          <div className="text-center mb-3.5 select-none">
            <h2 
              className="text-base font-bold text-slate-800 dark:text-[#eeeeee] cursor-default inline-block"
              onClick={handleDevtoolsEasterEgg}
            >
              {version}
            </h2>
            <p className="text-[12px] text-slate-500 dark:text-[#999999] mt-0.5">{t('home.subtitle')}</p>
          </div>

          <div className="space-y-2.5">
            {/* 2x2 紧凑信息网格：作者 / 网站 / 开源仓库 / 联系邮箱 */}
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#222222] border border-slate-100 dark:border-[#2a2a2a]">
                <div className="w-7 h-7 rounded-full bg-indigo-100 dark:bg-indigo-900/40 flex items-center justify-center shrink-0">
                  <Info size={14} className="text-indigo-600 dark:text-indigo-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider leading-tight">{t('about.author')}</p>
                  <p className="text-[13px] font-medium text-slate-700 dark:text-[#cccccc] truncate mt-0.5">BA8BAK</p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#222222] border border-slate-100 dark:border-[#2a2a2a]">
                <div className="w-7 h-7 rounded-full bg-sky-100 dark:bg-sky-900/40 flex items-center justify-center shrink-0">
                  <Globe size={14} className="text-sky-600 dark:text-sky-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider leading-tight">{t('about.website')}</p>
                  <a 
                    href="https://ba8bak.de" 
                    target="_blank" rel="noopener noreferrer"
                    title="https://ba8bak.de"
                    className="text-[13px] font-medium text-sky-600 dark:text-sky-400 hover:underline truncate block mt-0.5"
                  >
                    ba8bak.de
                  </a>
                </div>
              </div>

              <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#222222] border border-slate-100 dark:border-[#2a2a2a]">
                <div className="w-7 h-7 rounded-full bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center shrink-0">
                  <GithubIcon size={14} className="text-purple-600 dark:text-purple-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider leading-tight">{t('about.repo')}</p>
                  <a 
                    href="https://github.com/Ansen/MoYu" 
                    target="_blank" rel="noopener noreferrer"
                    title="https://github.com/Ansen/MoYu"
                    className="text-[12.5px] font-medium text-purple-600 dark:text-purple-400 hover:underline truncate block mt-0.5"
                  >
                    Ansen/MoYu
                  </a>
                </div>
              </div>

              <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#222222] border border-slate-100 dark:border-[#2a2a2a]">
                <div className="w-7 h-7 rounded-full bg-rose-100 dark:bg-rose-900/40 flex items-center justify-center shrink-0">
                  <Mail size={14} className="text-rose-600 dark:text-rose-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider leading-tight">{t('about.email')}</p>
                  <a 
                    href="mailto:cq.ba8bak@gmail.com" 
                    title="cq.ba8bak@gmail.com"
                    className="text-[12px] font-medium text-rose-600 dark:text-rose-400 hover:underline truncate block mt-0.5"
                  >
                    cq.ba8bak@gmail.com
                  </a>
                </div>
              </div>
            </div>

            {/* 微信小程序常驻展开卡片（左码右文） */}
            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-800/30 select-none">
              <div className="p-1 rounded-lg bg-white shrink-0 border border-emerald-200/70 dark:border-emerald-900/50 shadow-2xs">
                <img
                  src={miniProgramQr}
                  alt={t('about.miniprogram.name', '摩斯密码学习与练习')}
                  className="w-20 h-20 rounded-md object-contain block"
                />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <Smartphone size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold uppercase tracking-wider truncate">
                    {t('about.miniprogram.title')}
                  </p>
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 font-medium leading-none shrink-0">
                    随时随地
                  </span>
                </div>
                <p className="text-[14px] font-bold text-slate-800 dark:text-slate-100 mt-1 truncate">
                  {t('about.miniprogram.name', '摩斯密码学习与练习')}
                </p>
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                  {t('about.miniprogram.scan_tip', '微信扫一扫 · 打开「摩斯密码学习与练习」即刻练习')}
                </p>
              </div>
            </div>
          </div>
          
          <div className="mt-4 flex flex-col items-center">
            {updateStatus === 'checking' ? (
              <div className="flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400 py-1.5">
                <span className="animate-spin h-3.5 w-3.5 border-2 border-indigo-600 border-t-transparent rounded-full"></span>
                {t('update.checking')}
              </div>
            ) : (
              <button 
                type="button"
                onClick={handleCheckUpdate}
                className="px-4 py-1.5 text-[13px] font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors shadow-sm cursor-pointer"
              >
                {t('update.check')}
              </button>
            )}
            
            {updateStatus === 'uptodate' && (
              <p className="mt-1.5 text-xs text-green-600 dark:text-green-400 font-medium">{t('update.uptodate')}</p>
            )}
            {updateStatus === 'error' && (
              <p className="mt-1.5 text-xs text-rose-500 font-medium">{t('update.failed')}</p>
            )}
          </div>
          
          <div className="mt-3 text-center">
            <p className="text-[11px] text-slate-400 dark:text-[#666666]">
              &copy; {new Date().getFullYear()} BA8BAK. All rights reserved.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
