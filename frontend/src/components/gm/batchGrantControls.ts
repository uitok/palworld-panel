export const grantInput = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800';
export const grantButton = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-sky-400 disabled:cursor-not-allowed disabled:opacity-40';
export const primaryGrantButton = 'rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40';
export const playerLimit = 100;

export function isGrantNumber(value: number, max = 2_147_483_647) {
  return Number.isInteger(value) && value > 0 && value <= max;
}
