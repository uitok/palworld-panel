import type React from 'react';
import { AlertTriangle, CheckCircle2, Plus, Save, Shield } from 'lucide-react';
import type { FieldSchema } from '../../types';
import { coerceInitialValue, groupLabels, type usePalworldIni } from './usePalworldIni';

export const PalworldIniPanel: React.FC<{ config: ReturnType<typeof usePalworldIni> }> = ({ config }) => {
  const {
    activeFields, activeGroup, applyConfigDraft, clearSecrets, configDraft, dirtyKeys, draft, errorCount, formatIssues,
    groups, issues, originalKeys, path, pendingRestart, save, setActiveGroup, setClearSecrets,
    updateField, validate, version, versionInfo, warningCount,
  } = config;

  return (
    <>
      {pendingRestart && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 px-5 py-4">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-800">
            <AlertTriangle size={16} />
            配置已写入，等待重启生效
          </div>
          <p className="mt-1 text-[11px] font-medium leading-relaxed text-amber-700">
            PalWorldSettings.ini 修改后需要重启 Palworld 服务端。启动后的状态接口会清除待重启标记。
          </p>
        </div>
      )}

      {formatIssues.some((issue) => issue.code === 'string_not_quoted') && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">
          <AlertTriangle size={15} />
          密码字符串格式不正确，将在应用草稿时自动修复。
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
          <div className="mb-4 rounded-2xl bg-slate-50 p-4">
            <p className="text-[11px] font-semibold text-slate-400">配置规范</p>
            <p className="mt-1 text-sm font-bold text-slate-800">配置规范 {version}</p>
            <dl className="mt-3 grid gap-1.5 text-[10px] font-semibold text-slate-500">
              <div className="flex justify-between gap-3"><dt>游戏版本</dt><dd>{versionInfo?.game_version || '离线未知'}</dd></div>
              <div className="flex justify-between gap-3"><dt>当前 Build</dt><dd>{versionInfo?.current_build_id || '未知'}</dd></div>
              <div className="flex justify-between gap-3"><dt>最新 Build</dt><dd>{versionInfo?.latest_build_id || '未检查'}</dd></div>
              <div className="flex justify-between gap-3">
                <dt>兼容状态</dt>
                <dd>{versionInfo?.compatible === true ? '兼容' : versionInfo?.compatible === false ? '不匹配' : '待运行确认'}</dd>
              </div>
            </dl>
            <p className="mt-2 break-all text-[10px] font-medium leading-relaxed text-slate-400">
              {path || '配置文件尚未初始化'}
            </p>
          </div>

          {versionInfo?.compatibility_warnings && versionInfo.compatibility_warnings.length > 0 && (
            <div className="mb-4 rounded-2xl border border-amber-100 bg-amber-50 p-3 text-[10px] font-semibold leading-relaxed text-amber-800">
              {versionInfo.compatibility_warnings.join(' / ')}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:flex xl:flex-col">
            {groups.length > 0 ? (
              groups.map((group) => (
                <button
                  type="button"
                  key={group.id}
                  onClick={() => setActiveGroup(group.id)}
                  className={`shrink-0 rounded-xl px-4 py-3 text-left text-xs font-bold transition-all ${
                    activeGroup === group.id
                      ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-200'
                      : 'bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                  }`}
                >
                  {group.label}
                </button>
              ))
            ) : (
              <p className="rounded-2xl bg-slate-50 p-4 text-xs font-semibold text-slate-400">
                后端未返回配置 schema。请先完成开服初始化，或检查 `/config/palworld/schema`。
              </p>
            )}
          </div>
        </aside>

        <section className="min-w-0 rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
          <div className="mb-5 flex flex-col gap-3 border-b border-slate-100 pb-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="text-[16px] font-bold text-slate-800">{groupLabels[activeGroup] || activeGroup}</h3>
              <p className="mt-1 text-xs font-medium text-slate-400">
                字段来自后端 `/config/palworld/schema`，保存前会执行后端校验。
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={validate}
                className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <CheckCircle2 size={14} />
                校验
              </button>
              <button
                type="button"
                onClick={save}
                className="flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-600"
              >
                <Save size={14} />
                保存
              </button>
              {configDraft && (configDraft.status === 'draft' || configDraft.status === 'failed') && (
                <button
                  type="button"
                  onClick={() => void applyConfigDraft()}
                  className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 size={14} />
                  应用草稿
                </button>
              )}
            </div>
          </div>

          {issues.length > 0 && (
            <div className="mb-5 rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-slate-700">
                <Shield size={15} className={errorCount > 0 ? 'text-rose-500' : 'text-amber-500'} />
                校验结果：{errorCount} 个错误，{warningCount} 个警告
              </div>
              <div className="grid gap-2">
                {issues.map((issue, index) => (
                  <p
                    key={index}
                    className={`rounded-xl px-3 py-2 text-[11px] font-semibold ${
                      issue.severity === 'error'
                        ? 'bg-rose-50 text-rose-700'
                        : issue.severity === 'warning'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-sky-50 text-sky-700'
                    }`}
                  >
                    {issue.field ? `${issue.field}: ` : ''}
                    {issue.message}
                  </p>
                ))}
              </div>
            </div>
          )}

          {activeFields.length > 0 ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {activeFields.map((field) => (
                <FieldControl
                  key={field.key}
                  field={field}
                  value={draft[field.key]}
                  isSet={originalKeys.has(field.key) || dirtyKeys.has(field.key)}
                  onChange={(value) => updateField(field.key, value)}
                  secretConfigured={field.key === 'AdminPassword'
                    ? originalKeys.has(field.key)
                    : field.key === 'ServerPassword' ? originalKeys.has(field.key) : false}
                  clearSecret={clearSecrets.has(field.key)}
                  onClearSecret={(clear) => setClearSecrets((current) => {
                    const next = new Set(current);
                    if (clear) next.add(field.key); else next.delete(field.key);
                    return next;
                  })}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-12 text-center text-xs font-semibold text-slate-400">
              暂无可编辑配置字段
            </div>
          )}

          <div className="sticky bottom-20 mt-6 flex justify-end border-t border-slate-100 bg-white/95 pt-4 backdrop-blur lg:bottom-0">
            <button
              type="button"
              onClick={save}
              className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-sky-500 px-6 py-3.5 text-xs font-bold text-white hover:bg-sky-600 sm:w-auto"
            >
              <Save size={15} />
              保存全部参数
            </button>
          </div>
        </section>
      </div>
    </>
  );
};

const FieldControl: React.FC<{
  field: FieldSchema;
  value: string | number | boolean | undefined;
  isSet: boolean;
  onChange: (value: string | number | boolean) => void;
  secretConfigured?: boolean;
  clearSecret?: boolean;
  onClearSecret?: (clear: boolean) => void;
}> = ({ field, value, isSet, onChange, secretConfigured, clearSecret, onClearSecret }) => {
  const commonLabel = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <span className="break-all text-xs font-bold text-slate-700">{field.label || field.key}</span>
        <p className="mt-0.5 break-all font-mono text-[9px] font-semibold leading-relaxed text-slate-400">
          {field.key}
        </p>
        <p className="mt-0.5 text-[10px] font-medium leading-relaxed text-slate-400">{field.description}</p>
      </div>
      {field.requires_restart && (
        <span className="shrink-0 rounded-lg bg-amber-50 px-2 py-0.5 text-[9px] font-bold text-amber-600">需重启</span>
      )}
    </div>
  );

  if (!isSet) {
    const initialValue =
      coerceInitialValue(field, field.default) ??
      (field.type === 'bool' ? false : field.type === 'int' || field.type === 'float' ? 0 : '');
    return (
      <div className="flex min-h-[104px] flex-col justify-between rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-4">
        {commonLabel}
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-[10px] font-semibold text-slate-400">
            {field.default === undefined ? '当前未设置' : `当前未设置，服务端默认 ${field.default}`}
          </span>
          <button
            type="button"
            onClick={() => onChange(initialValue)}
            className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100"
          >
            <Plus size={12} />
            设置
          </button>
        </div>
      </div>
    );
  }

  if (field.type === 'bool') {
    return (
      <label className="flex min-h-[104px] flex-col justify-between rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
        {commonLabel}
        <div className="mt-3 flex items-center gap-2 text-xs font-semibold text-slate-600">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => onChange(event.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-sky-500 focus:ring-sky-500"
          />
          {value ? '开启' : '关闭'}
        </div>
      </label>
    );
  }

  if (field.type === 'enum') {
    return (
      <label className="flex min-h-[104px] flex-col gap-3 rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
        {commonLabel}
        <select
          value={String(value ?? '')}
          onChange={(event) => onChange(event.target.value)}
          className="rounded-xl border border-slate-200 bg-white p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
        >
          {(field.enum || []).map((item) => (
            <option key={item} value={item}>
              {field.enum_labels?.[item] || item}
            </option>
          ))}
        </select>
      </label>
    );
  }

  const isSecret = field.key === 'AdminPassword' || field.key === 'ServerPassword';
  const inputType = isSecret ? 'password' : field.type === 'int' || field.type === 'float' ? 'number' : 'text';
  const step = field.type === 'float' ? '0.1' : '1';
  const isLongText = field.key.includes('Description') || field.type === 'list';

  return (
    <label className={`flex flex-col gap-3 rounded-2xl border border-slate-100 bg-slate-50/70 p-4 ${isLongText ? 'md:col-span-2' : ''}`}>
      {commonLabel}
      {isLongText ? (
        <textarea
          aria-label={field.label || field.key}
          value={String(value ?? '')}
          onChange={(event) => onChange(event.target.value)}
          rows={3}
          className="resize-none rounded-xl border border-slate-200 bg-white p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
        />
      ) : (
        <input
          aria-label={field.label || field.key}
          type={inputType}
          step={step}
          min={field.min}
          max={field.max}
          value={String(value ?? '')}
		  disabled={Boolean(clearSecret)}
		  placeholder={isSecret && secretConfigured ? '留空以保留现有密码' : undefined}
          onChange={(event) => {
            if (field.type === 'int' || field.type === 'float') {
              onChange(Number(event.target.value));
            } else {
              onChange(event.target.value);
            }
          }}
          className="rounded-xl border border-slate-200 bg-white p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
        />
      )}
	  {isSecret && secretConfigured && (
		<span className="inline-flex items-center gap-2 text-[11px] font-semibold text-rose-600">
		  <input
			type="checkbox"
			aria-label={`清除${field.label || field.key}`}
			checked={Boolean(clearSecret)}
			onChange={(event) => onClearSecret?.(event.target.checked)}
			className="h-4 w-4 rounded border-slate-300 text-rose-500 focus:ring-rose-500"
		  />
		  清除已保存的密码
		</span>
	  )}
    </label>
  );
};
