import React, { useState, useEffect } from 'react';
import { translations } from './locales.js';
import { I18nContext, translateMessage } from './context.js';

function getInitialLangSetting() {
  try {
    return localStorage.getItem('app_language') || 'system';
  } catch {
    return 'system';
  }
}

function resolveActiveLang(setting) {
  if (setting === 'system') {
    const navLang =
      typeof navigator !== 'undefined' && navigator.language
        ? navigator.language.toLowerCase()
        : 'zh';
    return navLang.startsWith('en') ? 'en' : 'zh';
  }
  return setting;
}

export function I18nProvider({ children }) {
  // 首帧同步读取语言设置，避免切换语言前闪烁默认中文
  const [langSetting, setLangSetting] = useState(getInitialLangSetting);
  const activeLang = resolveActiveLang(langSetting);

  useEffect(() => {
    try {
      if (langSetting !== 'system') {
        localStorage.setItem('app_language', langSetting);
      } else {
        localStorage.removeItem('app_language');
      }
    } catch {
      // 忽略存储异常
    }
  }, [langSetting]);

  const t = (key, params, fallback) =>
    translateMessage(translations[activeLang] || translations.zh, key, params, fallback);

  return (
    <I18nContext.Provider value={{ t, langSetting, setLangSetting, activeLang }}>
      {children}
    </I18nContext.Provider>
  );
}
