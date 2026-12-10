/* oxlint-disable react/only-export-components -- keep the paired provider and hook on the public i18n entry point */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

import { detectLocale, localeStorageKey, translate, type Locale, type Translator } from './runtime';

export { detectLocale, localeStorageKey, supportedLocales, translate, type Locale, type Translator } from './runtime';
export type { TranslationKey } from './locales';

type I18nValue = { locale: Locale; setLocale: (locale: Locale) => void; t: Translator };

const I18nContext = createContext<I18nValue>({ locale: 'zh-CN', setLocale: () => undefined, t: (key, params) => translate('zh-CN', key, params) });

export const I18nProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [locale, setLocale] = useState<Locale>(detectLocale);
  useEffect(() => {
    document.documentElement.lang = locale;
    window.localStorage.setItem(localeStorageKey, locale);
  }, [locale]);
  const value = useMemo<I18nValue>(() => ({ locale, setLocale, t: (key, params) => translate(locale, key, params) }), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export const useI18n = () => useContext(I18nContext);
