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

function configFields(
  config: ConfigDocument,
  update: (config: ConfigDocument) => void,
  zh: boolean,
  depth = 0,
): ReactNode {
  return Object.entries(config).map(([key, value]) => {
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
      input = <input type="checkbox" checked={value} onChange={(event) => set(event.target.checked)} />;
    } else if (typeof value === 'string') {
      input = <input type="text" value={value} onChange={(event) => set(event.target.value)} className={fieldClass} />;
    } else if (typeof value === 'number') {
      input = <input type="number" step="any" value={value} onChange={(event) => {
        if (Number.isFinite(event.target.valueAsNumber)) set(event.target.valueAsNumber);
      }} className={fieldClass} />;
    } else if (Array.isArray(value) && value.every((item) => typeof item === 'string' && !/[\r\n]/.test(item))) {
      input = (
        <textarea rows={2} value={value.join('\n')} onChange={(event) => {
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
            {configFields(draft, (config) => setText(JSON.stringify(config, null, 2)), zh)}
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
