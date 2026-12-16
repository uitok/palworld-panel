import React from 'react';
import { Sparkles } from 'lucide-react';
import { PAL_PRESETS, type PalPresetDefinition } from './palRulesHelpers';

export const PalPresetsBar: React.FC<{
  locale?: string;
  activePresetId?: string;
  onApply: (preset: PalPresetDefinition) => void;
}> = ({ locale = 'zh-CN', activePresetId, onApply }) => {
  const en = locale === 'en-US';
  return (
    <div className="mt-4 rounded-2xl border border-slate-100 bg-slate-50/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-black text-slate-700">
          <Sparkles size={13} className="text-amber-500" />
          {en ? 'One-Click Build Presets' : '一键流派预设（点击自动填充，仍可继续微调）'}
        </span>
        <span className="text-[10px] font-semibold text-slate-400">
          {en ? 'Safe legal stats & curated passives' : '遵循游戏合法满值区间与内部词条 ID'}
        </span>
      </div>
      <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {PAL_PRESETS.map((preset) => {
          const active = activePresetId === preset.id;
          return (
            <button
              type="button"
              key={preset.id}
              aria-label={en ? preset.enTitle : preset.title}
              aria-pressed={active}
              onClick={() => onApply(preset)}
              className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-all ${preset.tone} ${active ? 'ring-2 ring-sky-400' : ''}`}
            >
              <span className="flex items-center gap-1.5 text-xs font-black">
                <span aria-hidden="true">{preset.icon}</span>
                <span>{en ? preset.enTitle : preset.title}</span>
              </span>
              <span className="mt-1 line-clamp-1 text-[10px] font-semibold opacity-80">
                {en ? preset.enSubtitle : preset.subtitle}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
