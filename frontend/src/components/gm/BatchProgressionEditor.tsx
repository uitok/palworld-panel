import { useState } from 'react';
import type { PalDefenderProgressionGrantRequest } from '../../types';
import { useI18n } from '../../i18n';
import { grantInput, isGrantNumber, primaryGrantButton } from './batchGrantControls';

const fields = [
  ['EXP', 'Experience', '经验值'],
  ['TechnologyPoints', 'Technology points', '普通科技点'],
  ['AncientTechnologyPoints', 'Ancient technology points', '古代科技点'],
] as const;

export function BatchProgressionEditor({ disabled, onGrant }: {
  disabled: boolean;
  onGrant: (grant: PalDefenderProgressionGrantRequest) => void;
}) {
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const [values, setValues] = useState({ EXP: '', TechnologyPoints: '', AncientTechnologyPoints: '' });
  const grant: PalDefenderProgressionGrantRequest = {};
  let invalid = false;
  for (const [key] of fields) {
    if (!values[key].trim()) continue;
    const amount = Number(values[key]);
    if (!isGrantNumber(amount)) invalid = true;
    else grant[key] = amount;
  }
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-3">
      {fields.map(([key, english, chinese]) => <label key={key} className="block text-xs font-semibold text-slate-600">
        {en ? english : chinese}
        <input type="number" min={1} max={2_147_483_647} className={grantInput} value={values[key]}
          onChange={(event) => setValues({ ...values, [key]: event.target.value })} />
      </label>)}
    </div>
    <button type="button" className={primaryGrantButton} disabled={disabled || invalid || Object.keys(grant).length === 0}
      onClick={() => onGrant(grant)}>{en ? 'Grant progression to targets' : '批量发放成长数值'}</button>
  </div>;
}
