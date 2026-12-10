import { formatBytes } from '../../utils/format';
import type { Locale } from '../../i18n';

export const formatWorkshopBytes = (bytes?: number) => (
  formatBytes(bytes, { compact: true, empty: '-', maxUnit: 'GB' })
);

export const formatNumber = (value: number | undefined, locale: Locale) => {
  if (!value || value <= 0) return '-';
  return new Intl.NumberFormat(locale, { notation: value >= 10000 ? 'compact' : 'standard' }).format(value);
};

export const formatSteamTime = (value: number | undefined, locale: Locale) => {
  if (!value || value <= 0) return '-';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value * 1000));
};
