const decimalLabels = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
const binaryLabels = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const;

interface ByteFormatOptions {
  binary?: boolean;
  maxUnit?: (typeof decimalLabels)[number] | (typeof binaryLabels)[number];
  compact?: boolean;
  empty?: string;
}

export function formatBytes(bytes: number | undefined, options: ByteFormatOptions = {}): string {
  const { binary = false, maxUnit, compact = false, empty } = options;
  if (bytes == null || !Number.isFinite(bytes)) return empty ?? '0 B';
  if (empty !== undefined && bytes <= 0) return empty;

  const labels: readonly string[] = binary ? binaryLabels : decimalLabels;
  const cap = maxUnit ? labels.indexOf(maxUnit) : -1;
  const maxIndex = cap >= 0 ? cap : labels.length - 1;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < maxIndex) {
    value /= 1024;
    unit++;
  }
  if (binary && unit === 0) return `${value} B`;
  const precision = unit === 0 || (compact && value >= 10) ? 0 : 1;
  return `${value.toFixed(precision)} ${labels[unit]}`;
}
