import { formatBytes } from '../../utils/format';

export const formatWorkshopBytes = (bytes?: number) => (
  formatBytes(bytes, { compact: true, empty: '-', maxUnit: 'GB' })
);

export const formatNumber = (value?: number) => {
  if (!value || value <= 0) return '-';
  return new Intl.NumberFormat('zh-CN', { notation: value >= 10000 ? 'compact' : 'standard' }).format(value);
};

export const formatSteamTime = (value?: number) => {
  if (!value || value <= 0) return '-';
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' }).format(new Date(value * 1000));
};
