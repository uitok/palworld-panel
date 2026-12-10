import enUS from './en-US/index.ts';
import zhCN from './zh-CN/index.ts';

export type TranslationKey = keyof typeof zhCN;

export const dictionaries = {
  'zh-CN': zhCN,
  'en-US': enUS,
} satisfies Record<string, Record<TranslationKey, string>>;
