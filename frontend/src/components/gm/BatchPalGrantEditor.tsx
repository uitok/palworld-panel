import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { palDefenderGMApi, type BatchPalGrant } from '../../api/paldefenderGM';
import { useI18n } from '../../i18n';
import { GrantCatalogPicker } from './BatchGrantFields';
import { grantInput, isGrantNumber, primaryGrantButton } from './batchGrantControls';

type PalMode = 'catalog' | 'preset' | 'custom';
const palIdentifier = /^[\w:-]{1,128}$/;

export function BatchPalGrantEditor({ disabled, onGrant }: {
  disabled: boolean;
  onGrant: (grant: BatchPalGrant) => void;
}) {
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const [mode, setMode] = useState<PalMode>('catalog');
  const [palID, setPalID] = useState('');
  const [level, setLevel] = useState('1');
  const [count, setCount] = useState('1');
  const [template, setTemplate] = useState('');
  const [templateJSON, setTemplateJSON] = useState('');
  const pals = useQuery({
    queryKey: ['paldefender-gm', 'catalog', 'pals'],
    queryFn: () => palDefenderGMApi.palCatalog('', 5000, true),
    staleTime: 30 * 60 * 1000,
    enabled: mode === 'catalog',
  });
  const templates = useQuery({
    queryKey: ['paldefender-gm', 'templates'],
    queryFn: palDefenderGMApi.templates,
    enabled: mode === 'preset',
  });

  let grant: BatchPalGrant | undefined;
  if (mode === 'catalog' && palIdentifier.test(palID.trim()) && isGrantNumber(Number(level), 255) && isGrantNumber(Number(count), 100)) {
    grant = { Pals: Array.from({ length: Number(count) }, () => ({ PalID: palID.trim(), Level: Number(level) })) };
  }
  if (mode === 'preset' && template && isGrantNumber(Number(count), 20)) {
    grant = { PalTemplates: Array.from({ length: Number(count) }, () => template) };
  }
  if (mode === 'custom' && isGrantNumber(Number(count), 20) && templateJSON) {
    try {
      const parsed = JSON.parse(templateJSON);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.PalID === 'string' && palIdentifier.test(parsed.PalID.trim())) {
        grant = { Template: parsed, Count: Number(count) };
      }
    } catch {
      // Disable submission while the operator is editing incomplete JSON.
    }
  }

  return <div className="space-y-3">
    <label className="block text-xs font-semibold text-slate-600">
      {en ? 'Pal grant source' : '帕鲁发放来源'}
      <select className={grantInput} value={mode} onChange={(event) => {
        setMode(event.target.value as PalMode);
        setCount('1');
      }}>
        <option value="catalog">{en ? 'Pal catalog' : '帕鲁目录'}</option>
        <option value="preset">{en ? 'Saved Pal template' : '已保存的帕鲁模板'}</option>
        <option value="custom">{en ? 'Custom JSON template' : '自定义 JSON 模板'}</option>
      </select>
    </label>
    {mode === 'catalog' && <>
      <GrantCatalogPicker kind="pals" entries={pals.data?.items ?? []} value={palID} onChange={setPalID} label="Pal ID" />
      <label className="block text-xs font-semibold text-slate-600">
        {en ? 'Level' : '等级'}
        <input type="number" min={1} max={255} className={grantInput} value={level} onChange={(event) => setLevel(event.target.value)} />
      </label>
    </>}
    {mode === 'preset' && <label className="block text-xs font-semibold text-slate-600">
      {en ? 'Saved template' : '已保存的模板'}
      <select className={grantInput} value={template} onChange={(event) => setTemplate(event.target.value)}>
        <option value="">{en ? 'Choose a template' : '选择模板'}</option>
        {(templates.data?.templates ?? []).map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
      </select>
      {templates.error && <span role="alert" className="mt-1 block text-rose-700">{templates.error.message}</span>}
    </label>}
    {mode === 'custom' && <label className="block text-xs font-semibold text-slate-600">
      {en ? 'Pal template JSON' : '帕鲁模板 JSON'}
      <textarea rows={6} value={templateJSON} onChange={(event) => setTemplateJSON(event.target.value)}
        placeholder={'{"PalID":"Anubis","Level":1}'} className={`${grantInput} resize-y font-mono`} />
    </label>}
    <label className="block text-xs font-semibold text-slate-600">
      {en ? 'Quantity per player' : '每人数量'}
      <input type="number" min={1} max={mode === 'catalog' ? 100 : 20} className={grantInput} value={count} onChange={(event) => setCount(event.target.value)} />
    </label>
    <button type="button" className={primaryGrantButton} disabled={disabled || !grant} onClick={() => { if (grant) onGrant(grant); }}>
      {en ? 'Grant Pals to targets' : '批量发放帕鲁'}
    </button>
  </div>;
}
