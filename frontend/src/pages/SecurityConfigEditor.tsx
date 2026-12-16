import type { ReactNode } from 'react';

export type ConfigDocument = Record<string, unknown>;
export type SecurityConfigMode = 'structured' | 'json';

const isConfigDocument = (value: unknown): value is ConfigDocument =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

interface ConfigChange {
  path: string;
  before: unknown;
  after: unknown;
}

interface StructuredBooleanSpec {
  kind: 'boolean';
  key: string;
  defaultValue: boolean;
  zhLabel: string;
  enLabel: string;
  zhHint?: string;
  enHint?: string;
  warning?: boolean;
}

interface StructuredNumberSpec {
  kind: 'number';
  key: string;
  defaultValue: number;
  min?: number;
  step?: number;
  zhLabel: string;
  enLabel: string;
  zhHint?: string;
  enHint?: string;
}

type StructuredFieldSpec = StructuredBooleanSpec | StructuredNumberSpec;

interface StructuredGroupSpec {
  id: string;
  zhTitle: string;
  enTitle: string;
  zhSubtitle: string;
  enSubtitle: string;
  fields: StructuredFieldSpec[];
}

const PALDEFENDER_STRUCTURED_GROUPS: StructuredGroupSpec[] = [
  {
    id: 'anti-cheat-switches',
    zhTitle: '反作弊分项开关（v1.10.0，共 17 项）',
    enTitle: 'Anti-cheat feature switches (v1.10.0, 17 switches)',
    zhSubtitle: '支持单独关闭任意反作弊子项，官方默认全部启用（true）。',
    enSubtitle: 'Every anti-cheat sub-check can be toggled individually; all default to true.',
    fields: [
      { kind: 'boolean', key: 'itemSpawnDetectionEnabled', defaultValue: true, zhLabel: '物品刷取拦截', enLabel: 'Item spawn detection' },
      { kind: 'boolean', key: 'flyDetectionEnabled', defaultValue: true, zhLabel: '非法飞行检测', enLabel: 'Illegal flight detection' },
      { kind: 'boolean', key: 'interactionDistanceDetectionEnabled', defaultValue: true, zhLabel: '超距交互与开箱拦截', enLabel: 'Interaction distance detection' },
      { kind: 'boolean', key: 'lockedRecipeDetectionEnabled', defaultValue: true, zhLabel: '未解锁配方制作拦截', enLabel: 'Locked recipe detection' },
      { kind: 'boolean', key: 'techPointDetectionEnabled', defaultValue: true, zhLabel: '无科技点强解科技拦截', enLabel: 'Tech point unlock detection' },
      { kind: 'boolean', key: 'palSphereDetectionEnabled', defaultValue: true, zhLabel: '无球投掷帕鲁球拦截', enLabel: 'Pal Sphere inventory check' },
      { kind: 'boolean', key: 'palStatsDetectionEnabled', defaultValue: true, zhLabel: '非法帕鲁属性检测', enLabel: 'Illegal Pal stats detection' },
      { kind: 'boolean', key: 'debugFunctionDetectionEnabled', defaultValue: true, zhLabel: '调试与开发函数拦截', enLabel: 'Debug function protection' },
      { kind: 'boolean', key: 'forgedDamageDetectionEnabled', defaultValue: true, zhLabel: '伪造伤害与无伤秒杀拦截', enLabel: 'Forged damage protection' },
      { kind: 'boolean', key: 'pvpDetectionEnabled', defaultValue: true, zhLabel: '非 PvP 越权伤害拦截', enLabel: 'Unauthorized PvP damage protection' },
      { kind: 'boolean', key: 'liftDetectionEnabled', defaultValue: true, zhLabel: '非法举起玩家/帕鲁拦截', enLabel: 'Illegal lift protection' },
      { kind: 'boolean', key: 'dismantleDetectionEnabled', defaultValue: true, zhLabel: '跨公会拆建拦截', enLabel: 'Cross-guild dismantle protection' },
      { kind: 'boolean', key: 'renameDetectionEnabled', defaultValue: true, zhLabel: '越权修改他人名称拦截', enLabel: 'Unauthorized rename protection' },
      { kind: 'boolean', key: 'containerAccessDetectionEnabled', defaultValue: true, zhLabel: '跨公会容器越权读写拦截', enLabel: 'Cross-guild container protection' },
      { kind: 'boolean', key: 'itemDupeDetectionEnabled', defaultValue: true, zhLabel: '负数数量复制物品拦截', enLabel: 'Negative-count item dupe protection' },
      { kind: 'boolean', key: 'inventoryProtectionEnabled', defaultValue: true, zhLabel: '在线玩家背包防盗刷保护', enLabel: 'Online player inventory protection' },
      { kind: 'boolean', key: 'fleaMarketDetectionEnabled', defaultValue: true, zhLabel: '跳蚤市场越权与盗刷拦截', enLabel: 'Flea market exploit protection' },
    ],
  },
  {
    id: 'detection-thresholds',
    zhTitle: '反作弊检测阈值（v1.9.4+）',
    enTitle: 'Detection thresholds (v1.9.4+)',
    zhSubtitle: 'v1.9.4 重构耐力与伤害检测逻辑，大幅降低延迟与连击导致的误报。',
    enSubtitle: 'v1.9.4 reworked stamina and damage checks with updated thresholds to avoid false positives.',
    fields: [
      {
        kind: 'number',
        key: 'staminaCheatDetectionThresholdSeconds',
        defaultValue: 5,
        min: 1,
        step: 0.5,
        zhLabel: '无耐力持续冲刺/滑翔告警秒数',
        enLabel: 'Stamina cheat report threshold (s)',
        zhHint: '默认 5 秒（最小值 1.0），仅记录告警不自动封禁。',
        enHint: 'Default 5s (minimum 1.0); logs a report without punishing.',
      },
      {
        kind: 'number',
        key: 'damageCheatDetectionTolerancePercent',
        defaultValue: 25,
        min: 0,
        step: 1,
        zhLabel: '伤害反作弊容差百分比（%）',
        enLabel: 'Damage cheat tolerance (%)',
        zhHint: 'v1.9.4 默认由 5 上调至 25，兼容客户端攻击增益未同步的波动。',
        enHint: 'Default raised from 5 to 25 in v1.9.4 to allow unsynchronized attack buffs.',
      },
      {
        kind: 'number',
        key: 'damageCheatDetectionWeaponBasePowerMultiplier',
        defaultValue: 3.0,
        min: 1,
        step: 0.1,
        zhLabel: '武器基础威力倍率上限',
        enLabel: 'Max weapon base power multiplier',
        zhHint: 'v1.9.4 默认由 1.5 上调至 3.0，兼容近战连段与蓄力弓倍率。',
        enHint: 'Default raised from 1.5 to 3.0 in v1.9.4 for melee combos and bow charges.',
      },
    ],
  },
  {
    id: 'logging-switches',
    zhTitle: '新增审计与伤害日志开关（v1.10.0）',
    enTitle: 'Audit & damage logging switches (v1.10.0)',
    zhSubtitle: '可在控制台「实时日志」中切换对应 PalDefender 伤害日志通道查看输出。',
    enSubtitle: 'View dedicated damage logs via the PalDefender channels in Dashboard Live Logs.',
    fields: [
      {
        kind: 'boolean',
        key: 'logFleaMarket',
        defaultValue: true,
        zhLabel: '跳蚤市场交易日志',
        enLabel: 'Flea market activity log',
        zhHint: '默认开启，记录上架、改价、下架与购买物品/帕鲁。',
        enHint: 'Enabled by default; logs listings, price edits, removals, and purchases.',
      },
      {
        kind: 'boolean',
        key: 'logSummonDamage',
        defaultValue: true,
        zhLabel: '召唤帕鲁伤害与击杀榜单日志',
        enLabel: 'Summoned Pal damage & leaderboard log',
        zhHint: '默认开启，输出至 Logs/SummonDamage。',
        enHint: 'Enabled by default; writes to Logs/SummonDamage.',
      },
      {
        kind: 'boolean',
        key: 'logAllDamage',
        defaultValue: false,
        zhLabel: '全量伤害明细日志',
        enLabel: 'All entity hit damage log',
        zhHint: '高负载服务器慎开，日志量极大（输出至 Logs/Damage）。',
        enHint: 'Use with caution on busy servers: extremely high log volume (writes to Logs/Damage).',
        warning: true,
      },
    ],
  },
];

const groupedKeySet = new Set(
  PALDEFENDER_STRUCTURED_GROUPS.flatMap((group) => group.fields.map((field) => field.key)),
);

function compareConfig(before: ConfigDocument, after: ConfigDocument, path: string[] = []): ConfigChange[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys.flatMap((key): ConfigChange[] => {
    const oldValue = Object.hasOwn(before, key) ? before[key] : undefined;
    const newValue = Object.hasOwn(after, key) ? after[key] : undefined;
    const nextPath = [...path, key];
    if (isConfigDocument(oldValue) && isConfigDocument(newValue) && path.length < 12) {
      return compareConfig(oldValue, newValue, nextPath);
    }
    return JSON.stringify(oldValue) === JSON.stringify(newValue)
      ? []
      : [{ path: '/' + nextPath.map((part) => part.replaceAll('~', '~0').replaceAll('/', '~1')).join('/'), before: oldValue, after: newValue }];
  });
}

const fieldClass = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-normal text-slate-800 focus:border-sky-500 focus:outline-none';

function renderStructuredGroups(
  config: ConfigDocument,
  update: (config: ConfigDocument) => void,
  zh: boolean,
): ReactNode {
  return PALDEFENDER_STRUCTURED_GROUPS.map((group) => (
    <fieldset key={group.id} className="col-span-full grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-3">
      <legend className="px-2 text-xs font-bold text-slate-800">{zh ? group.zhTitle : group.enTitle}</legend>
      <p className="col-span-full -mt-1 text-[11px] font-medium text-slate-500">{zh ? group.zhSubtitle : group.enSubtitle}</p>
      {group.fields.map((spec) => {
        const present = Object.hasOwn(config, spec.key);
        const rawValue = present ? config[spec.key] : undefined;
        const set = (next: unknown) => update({ ...config, [spec.key]: next });
        const hint = zh ? spec.zhHint : spec.enHint;
        const isWarning = spec.kind === 'boolean' && spec.warning;
        return (
          <label
            key={spec.key}
            className={`flex flex-col items-start gap-1.5 rounded-xl border p-3 text-xs font-semibold ${
              isWarning ? 'border-amber-200 bg-amber-50/70 text-amber-950' : 'border-slate-100 bg-slate-50 text-slate-700'
            }`}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="break-all font-bold">{zh ? spec.zhLabel : spec.enLabel}</span>
              {!present && (
                <span className="shrink-0 rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                  {zh ? `默认 ${String(spec.defaultValue)}` : `Default ${String(spec.defaultValue)}`}
                </span>
              )}
            </div>
            <span className="break-all font-mono text-[10px] font-normal text-slate-500">{spec.key}</span>
            {spec.kind === 'boolean' ? (
              <input
                type="checkbox"
                aria-label={spec.key}
                checked={typeof rawValue === 'boolean' ? rawValue : spec.defaultValue}
                onChange={(event) => set(event.target.checked)}
              />
            ) : (
              <input
                type="number"
                aria-label={spec.key}
                min={spec.min}
                step={spec.step ?? 'any'}
                value={typeof rawValue === 'number' ? rawValue : spec.defaultValue}
                onChange={(event) => {
                  if (Number.isFinite(event.target.valueAsNumber)) set(event.target.valueAsNumber);
                }}
                className={fieldClass}
              />
            )}
            {hint && (
              <span className={`text-[11px] font-medium leading-4 ${isWarning ? 'text-amber-800' : 'text-slate-500'}`}>
                {hint}
              </span>
            )}
          </label>
        );
      })}
    </fieldset>
  ));
}

function configFields(
  config: ConfigDocument,
  update: (config: ConfigDocument) => void,
  zh: boolean,
  depth = 0,
): ReactNode {
  return Object.entries(config)
    .filter(([key]) => depth > 0 || !groupedKeySet.has(key))
    .map(([key, value]) => {
      const set = (next: unknown) => update({ ...config, [key]: next });
      if (isConfigDocument(value) && depth < 8 && Object.keys(value).length > 0) {
        return (
          <fieldset key={key} className="col-span-full grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-2 xl:grid-cols-3">
            <legend className="px-1.5 text-xs font-bold text-slate-800">{key}</legend>
            {configFields(value, set, zh, depth + 1)}
          </fieldset>
        );
      }
      let input: ReactNode;
      if (typeof value === 'boolean') {
        input = <input type="checkbox" aria-label={key} checked={value} onChange={(event) => set(event.target.checked)} />;
      } else if (typeof value === 'string') {
        input = <input type="text" aria-label={key} value={value} onChange={(event) => set(event.target.value)} className={fieldClass} />;
      } else if (typeof value === 'number') {
        input = <input type="number" aria-label={key} step="any" value={value} onChange={(event) => {
          if (Number.isFinite(event.target.valueAsNumber)) set(event.target.valueAsNumber);
        }} className={fieldClass} />;
      } else if (Array.isArray(value) && value.every((item) => typeof item === 'string' && !/[\r\n]/.test(item))) {
        input = (
          <textarea aria-label={key} rows={2} value={value.join('\n')} onChange={(event) => {
            set(event.target.value === '' ? [] : event.target.value.split('\n'));
          }} className={fieldClass} placeholder={zh ? '每行一项' : 'One entry per line'} />
        );
      } else {
        input = <span className="break-all text-slate-500">{zh ? '在 JSON 模式中编辑' : 'Edit in JSON mode'}</span>;
      }
      return (
        <label key={key} className="flex flex-col items-start gap-1.5 rounded-xl bg-slate-50 p-3 text-xs font-semibold text-slate-700">
          <span className="break-all">{key}</span>
          {input}
        </label>
      );
    });
}

interface SecurityConfigEditorProps {
  mode: SecurityConfigMode;
  setMode: (mode: SecurityConfigMode) => void;
  text: string;
  setText: (value: string) => void;
  saved: ConfigDocument;
  draft: ConfigDocument | null;
  zh: boolean;
}

export function SecurityConfigEditor({ mode, setMode, text, setText, saved, draft, zh }: SecurityConfigEditorProps) {
  const changes = mode === 'json' && draft ? compareConfig(saved, draft) : [];
  const diffLabel = zh ? '未保存的 JSON 更改' : 'Unsaved JSON changes';
  const commitDraft = (config: ConfigDocument) => setText(JSON.stringify(config, null, 2));
  return (
    <>
      <div className="mb-4 flex gap-2">
        {([
          ['structured', zh ? '结构化配置' : 'Structured config'],
          ['json', zh ? 'JSON 与差异' : 'JSON & diff'],
        ] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 aria-pressed:border-sky-300 aria-pressed:bg-sky-50">
            {label}
          </button>
        ))}
      </div>
      {mode === 'structured' ? (
        draft && Object.keys(draft).length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {configFields(draft, commitDraft, zh)}
            {renderStructuredGroups(draft, commitDraft, zh)}
          </div>
        ) : (
          <p className="text-sm text-slate-500">{draft
            ? (zh ? '暂无配置项。应用 Balanced 预设或在 JSON 模式中添加。' : 'Apply the Balanced preset or add settings in JSON mode.')
            : (zh ? '请先在 JSON 模式中修复草稿。' : 'Fix the draft in JSON mode to edit its fields.')}</p>
        )
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <textarea
            aria-label={zh ? 'Config.json 草稿' : 'Config.json draft'}
            aria-invalid={!draft}
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={18}
            className="w-full resize-y rounded-2xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs font-semibold leading-relaxed text-emerald-300 focus:border-sky-500 focus:outline-none"
          />
          <section aria-label={diffLabel} className="min-w-0 rounded-2xl border border-slate-200 p-4">
            <h4 className="mb-3 text-sm font-bold text-slate-800">{diffLabel}</h4>
            {!draft ? <p className="text-xs text-rose-700">{zh ? '草稿必须是一个 JSON 对象。' : 'The draft must be a JSON object.'}</p>
              : changes.length === 0 ? <p className="text-xs text-slate-500">{zh ? '与已保存配置相同。' : 'Matches the saved config.'}</p> : (
                <ul className="flex flex-col gap-2">
                  {changes.map(({ path, before, after }) => (
                    <li key={path} className="break-all rounded-lg bg-slate-50 p-2 font-mono text-xs">
                      <p className="font-bold text-slate-900">{path}</p>
                      {before !== undefined && <pre className="whitespace-pre-wrap text-rose-700">- {JSON.stringify(before)}</pre>}
                      {after !== undefined && <pre className="whitespace-pre-wrap text-emerald-700">+ {JSON.stringify(after)}</pre>}
                    </li>
                  ))}
                </ul>
              )}
          </section>
        </div>
      )}
    </>
  );
}
