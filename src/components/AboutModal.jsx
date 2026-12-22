import React, { useEffect, useState } from 'react';
import { X, Mail, Globe, Info, Smartphone } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { checkForUpdates } from '../utils/updater';
import { useI18n } from '../i18n';
import Modal from './common/Modal';
import miniProgramQr from '../assets/morse-miniprogram-qrcode.jpg';

// 开发者调试工具彩蛋触发器（开发环境下连续快速点击 5 次切换 DevTools）
let easterEggClickCount = 0;
let easterEggLastClickTime = 0;

async function handleDevtoolsEasterEgg(e) {
  if (!import.meta.env.DEV) return;
  if (e && typeof e.stopPropagation === 'function') {
    e.stopPropagation();
  }
  const now = Date.now();
  easterEggClickCount = now - easterEggLastClickTime < 700 ? easterEggClickCount + 1 : 1;
  easterEggLastClickTime = now;

  if (easterEggClickCount >= 5) {
    easterEggClickCount = 0;
    try {
      await invoke('toggle_devtools');
    } catch (err) {
      console.warn('Toggle devtools invocation error:', err);
    }
  }
}

const GithubIcon = ({ size = 16, className = '' }) => (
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
  const [version, setVersion] = useState(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '');
  const { t } = useI18n();
  const [updateStatus, setUpdateStatus] = useState('idle'); // idle, checking, uptodate, error

  useEffect(() => {
    // 构建期已注入 __APP_VERSION__，仅在缺失时延迟加载 Tauri API 回退查询，避免多余 IPC
    if (version) return;
    import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then((v) => setVersion('v' + v))
      .catch(() => {});
  }, [version]);

  const handleCheckUpdate = async () => {
    try {
      setUpdateStatus('checking');
      const { hasUpdate, updateInfo } = await checkForUpdates();
      if (hasUpdate && updateInfo) {
        setUpdateStatus('idle');
        onUpdateFound?.(updateInfo);
      } else {
        setUpdateStatus('uptodate');
      }
    } catch {
      setUpdateStatus('error');
    }
  };

  const infoItems = [
    {
      key: 'author',
      label: t('about.author'),
      icon: Info,
      iconWrapClass: 'bg-indigo-100 dark:bg-indigo-900/40',
      iconClass: 'text-indigo-600 dark:text-indigo-400',
      text: 'BA8BAK',
    },
    {
      key: 'website',
      label: t('about.website'),
      icon: Globe,
      iconWrapClass: 'bg-sky-100 dark:bg-sky-900/40',
      iconClass: 'text-sky-600 dark:text-sky-400',
      text: 'ba8bak.de',
      href: 'https://ba8bak.de',
      title: 'https://ba8bak.de',
      linkClass: 'text-[13px] text-sky-600 dark:text-sky-400',
    },
    {
      key: 'repo',
      label: t('about.repo'),
      icon: GithubIcon,
      iconWrapClass: 'bg-purple-100 dark:bg-purple-900/40',
      iconClass: 'text-purple-600 dark:text-purple-400',
      text: 'Ansen/MoYu',
      href: 'https://github.com/Ansen/MoYu',
      title: 'https://github.com/Ansen/MoYu',
      linkClass: 'text-[12.5px] text-purple-600 dark:text-purple-400',
    },
    {
      key: 'email',
      label: t('about.email'),
      icon: Mail,
      iconWrapClass: 'bg-rose-100 dark:bg-rose-900/40',
      iconClass: 'text-rose-600 dark:text-rose-400',
      text: 'cq.ba8bak@gmail.com',
      href: 'mailto:cq.ba8bak@gmail.com',
      title: 'cq.ba8bak@gmail.com',
      linkClass: 'text-[12px] text-rose-600 dark:text-rose-400',
    },
  ];

  const header = (
    <div className="h-20 shrink-0 bg-gradient-to-br from-indigo-600 to-slate-900 relative flex items-center justify-center gap-2.5 select-none cursor-default">
      <img
        src="/logo-sm.png"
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
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      header={header}
      zIndex="z-[9999]"
      closeOnBackdrop
      widthClass="w-full max-w-[420px]"
      className="mx-4 max-h-[calc(100vh-3rem)] rounded-2xl border-line-default animate-in fade-in zoom-in-95 duration-200"
      bodyClassName="flex-1 px-5 py-4 overflow-y-auto custom-scrollbar"
    >
      <div className="text-center mb-3.5 select-none">
        <h2
          className="text-base font-bold text-ink-primary cursor-default inline-block"
          onClick={handleDevtoolsEasterEgg}
        >
          {version || 'v...'}
        </h2>
        <p className="text-[12px] text-ink-secondary mt-0.5">{t('home.subtitle')}</p>
      </div>

      <div className="space-y-2.5">
        {/* 2x2 紧凑信息网格：作者 / 网站 / 开源仓库 / 联系邮箱 */}
        <div className="grid grid-cols-2 gap-2">
          {infoItems.map(({ key, label, icon: Icon, iconWrapClass, iconClass, text, href, title, linkClass }) => (
            <div key={key} className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-surface-subtle border border-line-subtle">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${iconWrapClass}`}>
                <Icon size={14} className={iconClass} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-ink-muted font-semibold uppercase tracking-wider leading-tight">{label}</p>
                {href ? (
                  <a
                    href={href}
                    target={href.startsWith('mailto:') ? undefined : '_blank'}
                    rel={href.startsWith('mailto:') ? undefined : 'noopener noreferrer'}
                    title={title}
                    className={`font-medium hover:underline truncate block mt-0.5 ${linkClass}`}
                  >
                    {text}
                  </a>
                ) : (
                  <p className="text-[13px] font-medium text-ink-base truncate mt-0.5">{text}</p>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* 微信小程序常驻展开卡片（左码右文） */}
        <div className="flex items-center gap-3.5 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-800/30 select-none">
          <div className="p-1 rounded-lg bg-white shrink-0 border border-emerald-200/70 dark:border-emerald-900/50 shadow-2xs">
            <img
              src={miniProgramQr}
              alt={t('about.miniprogram.name')}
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
                {t('about.miniprogram.badge')}
              </span>
            </div>
            <p className="text-[14px] font-bold text-ink-primary mt-1 truncate">
              {t('about.miniprogram.name')}
            </p>
            <p className="text-[11.5px] text-ink-secondary mt-1 leading-snug">
              {t('about.miniprogram.scan_tip')}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-col items-center">
        {updateStatus === 'checking' ? (
          <div className="flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400 py-1.5">
            <span className="animate-spin h-3.5 w-3.5 border-2 border-indigo-600 border-t-transparent rounded-full" />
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
        <p className="text-[11px] text-ink-muted">
          &copy; {new Date().getFullYear()} BA8BAK. All rights reserved.
        </p>
      </div>
    </Modal>
  );
}
