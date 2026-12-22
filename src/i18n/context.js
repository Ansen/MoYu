import { createContext, useContext } from 'react';
import { translations } from './locales';

/**
 * 按字典翻译并做 {param} 插值（Provider 与默认上下文共用，保证唯一实现）
 */
export function translateMessage(dict, key, params, fallback) {
  let str = (dict || {})[key];
  if (str === undefined) {
    if (typeof params === 'string') {
      str = params;
    } else if (typeof fallback === 'string') {
      str = fallback;
    } else {
      str = key;
    }
  }
  if (params && typeof params === 'object') {
    Object.keys(params).forEach((k) => {
      str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), params[k]);
    });
  }
  return str;
}

const defaultContextValue = {
  t: (key, params, fallback) => translateMessage(translations.zh, key, params, fallback),
  langSetting: 'system',
  setLangSetting: () => {},
  activeLang: 'zh'
};

export const I18nContext = createContext(defaultContextValue);

export function useI18n() {
  return useContext(I18nContext) || defaultContextValue;
}
