import { dictionaries, type TranslationKey } from './locales/index.ts';

export const supportedLocales = ['zh-CN', 'en-US'] as const;
export type Locale = (typeof supportedLocales)[number];

type Params = Record<string, string | number>;
export type Translator = (key: TranslationKey, params?: Params) => string;

const normalizeLocale = (value?: string | null): Locale | null => {
  if (!value) return null;
  return value.toLowerCase().startsWith('zh') ? 'zh-CN' : value.toLowerCase().startsWith('en') ? 'en-US' : null;
};

export const localeStorageKey = 'palpanel.locale';

export const detectLocale = (): Locale => {
  if (typeof window === 'undefined') return 'zh-CN';
  const saved = normalizeLocale(window.localStorage.getItem(localeStorageKey));
  if (saved) return saved;
  for (const language of window.navigator.languages || [window.navigator.language]) {
    const locale = normalizeLocale(language);
    if (locale) return locale;
  }
  return 'en-US';
};

export const translate = (locale: Locale, key: TranslationKey, params?: Params) => {
  const dictionary = dictionaries[locale];
  return (dictionary[key] || dictionaries['zh-CN'][key]).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`));
};
