import React from 'react';
import { Languages, Library, ArrowRight } from 'lucide-react';
import { useI18n } from '../i18n';
import RecentFileItem from '../components/common/RecentFileItem';

function resolveGreetingKey() {
  const hour = new Date().getHours();
  if (hour < 6) return 'greeting.earlyMorning';
  if (hour < 12) return 'greeting.morning';
  if (hour < 14) return 'greeting.noon';
  if (hour < 18) return 'greeting.afternoon';
  return 'greeting.evening';
}

export default function HomeView({ setView, recentFiles, openFileProgrammatically }) {
  const { t } = useI18n();
  const greeting = t(resolveGreetingKey());

  const featureCards = [
    {
      id: 'translator',
      icon: Languages,
      title: t('home.translator.title'),
      desc: t('home.translator.desc'),
      iconWrapClass: 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400',
      actionClass: 'text-indigo-600 dark:text-indigo-400',
      iconClass: '',
    },
    {
      id: 'library',
      icon: Library,
      title: t('home.player.title'),
      desc: t('home.player.desc'),
      iconWrapClass: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400',
      actionClass: 'text-emerald-600 dark:text-emerald-400',
      iconClass: 'ml-1',
    },
  ];

  return (
    <div className="h-full overflow-y-auto bg-surface-subtle p-8 md:p-12 custom-scrollbar select-none text-ink-base">
      <div className="w-full space-y-12">
        {/* 头部问候 */}
        <div className="space-y-3">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-ink-primary">
            {greeting}, {t('home.welcome')}
          </h1>
          <p className="text-ink-secondary text-lg">{t('home.subtitle')}</p>
        </div>

        {/* 功能入口卡片 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {featureCards.map(({ id, icon: Icon, title, desc, iconWrapClass, actionClass, iconClass }) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className="group relative bg-surface-card rounded-xl border border-line-default p-8 hover:shadow-xl hover:-translate-y-1 transition-all cursor-pointer overflow-hidden text-left focus-visible:outline-2 focus-visible:outline-indigo-500"
            >
              <div className="absolute top-0 right-0 p-8 opacity-5 group-hover:opacity-10 transition-opacity pointer-events-none">
                <Icon size={120} />
              </div>
              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mb-6 shadow-sm ${iconWrapClass}`}>
                <Icon size={28} className={iconClass} />
              </div>
              <h2 className="text-xl font-bold text-ink-primary mb-3">{title}</h2>
              <p className="text-ink-secondary text-sm leading-relaxed mb-6">{desc}</p>
              <div className={`flex items-center font-medium text-sm gap-1 group-hover:gap-2 transition-all ${actionClass}`}>
                {t('home.card.launch')} <ArrowRight size={16} />
              </div>
            </button>
          ))}
        </div>

        {/* 最近打开的文件 */}
        {recentFiles && recentFiles.length > 0 && (
          <div className="pt-6">
            <h3 className="text-sm font-bold text-ink-muted uppercase tracking-wider mb-6">{t('home.recent')}</h3>
            <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
              {recentFiles.slice(0, 6).map((item, idx) => (
                <RecentFileItem
                  key={idx}
                  item={item}
                  onClick={() => {
                    setView('library');
                    openFileProgrammatically(item.path, item.name, item.type === 'folder');
                  }}
                  styleVariant="home"
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
