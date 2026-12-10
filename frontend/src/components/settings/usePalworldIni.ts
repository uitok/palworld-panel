import { useI18n, type TranslationKey } from '../../i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { serverApi } from '../../api/server';
import { settingsApi } from '../../api/settings';
import { useServerStore } from '../../store/useServerStore';
import type { FieldSchema, PalworldConfigDraft, PalworldFormatIssue, PalworldSettings, ServerVersionInfo, ValidationIssue } from '../../types';

export const groupLabels: Record<string, TranslationKey> = {
  server_management: 'settingsComponents.groupServerManagement',
  performance: 'settingsComponents.groupPerformance',
  game_balance: 'settingsComponents.groupGameBalance',
  features: 'settingsComponents.groupFeatures',
  pvp: 'settingsComponents.groupPvp',
  technology: 'settingsComponents.groupTechnology',
};

export const coerceInitialValue = (field: FieldSchema, value: unknown) => {
  const raw = value ?? field.default;
  if (raw === undefined) return undefined;
  if (field.type === 'bool') {
    return String(raw).toLowerCase() === 'true';
  }
  if (field.type === 'int' || field.type === 'float') {
    const number = Number(raw);
    return Number.isFinite(number) ? number : undefined;
  }
  return String(raw);
};

export const usePalworldIni = (setMessage: (message: string) => void) => {
  const { t } = useI18n();
  const { triggerRefresh } = useServerStore();
  const [fields, setFields] = useState<FieldSchema[]>([]);
  const [draft, setDraft] = useState<PalworldSettings>({});
  const [path, setPath] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [versionInfo, setVersionInfo] = useState<ServerVersionInfo | null>(null);
  const [originalKeys, setOriginalKeys] = useState<Set<string>>(new Set());
  const [dirtyKeys, setDirtyKeys] = useState<Set<string>>(new Set());
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [pendingRestart, setPendingRestart] = useState(false);
  const [configDraft, setConfigDraft] = useState<PalworldConfigDraft | null>(null);
  const [formatIssues, setFormatIssues] = useState<PalworldFormatIssue[]>([]);
  const [clearSecrets, setClearSecrets] = useState<Set<string>>(new Set());
  const [activeGroup, setActiveGroup] = useState('server_management');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [schema, status, serverVersion] = await Promise.all([
        settingsApi.getSchema(),
        serverApi.getStatus(),
        serverApi.getVersion(),
      ]);
      const config = status.config_exists
        ? await settingsApi.getSettings()
        : { settings: {}, path: status.settings_path || '', pending_restart: status.pending_restart, issues: [] };
      const nextDraft: PalworldSettings = {};
      schema.fields.forEach((field) => {
        nextDraft[field.key] = coerceInitialValue(field, config.settings[field.key]);
      });
      Object.entries(config.settings).forEach(([key, value]) => {
        if (!(key in nextDraft)) nextDraft[key] = value;
      });
      setFields(schema.fields);
      setVersion(schema.version);
      setVersionInfo(serverVersion);
      setDraft(nextDraft);
      const configuredKeys = new Set(Object.keys(config.settings));
      if (config.secret_state?.admin_password.configured) configuredKeys.add('AdminPassword');
      if (config.secret_state?.server_password.configured) configuredKeys.add('ServerPassword');
      setOriginalKeys(configuredKeys);
      setClearSecrets(new Set());
      setDirtyKeys(new Set());
      setPath(config.path);
      setIssues(config.issues || []);
      setPendingRestart(config.pending_restart);
      setConfigDraft(config.draft || null);
      setFormatIssues(config.format_issues || []);
      setActiveGroup(schema.fields[0]?.group || 'server_management');
    } catch (error) {
      setFields([]);
      setDraft({});
      setIssues([]);
      setMessage(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [setMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const ids = Array.from(new Set(fields.map((field) => field.group)));
    return ids.map((id) => ({ id, label: groupLabels[id] ? t(groupLabels[id]) : id, fields: fields.filter((field) => field.group === id) }));
  }, [fields, t]);

  const activeFields = groups.find((group) => group.id === activeGroup)?.fields || [];
  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.filter((issue) => issue.severity === 'warning').length;

  const updateField = (key: string, value: string | number | boolean) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setDirtyKeys((prev) => new Set(prev).add(key));
  };

  const submission = () =>
    Object.fromEntries(
      Object.entries(draft).filter(
        ([key, value]) => value !== undefined && (originalKeys.has(key) || dirtyKeys.has(key)),
      ),
    ) as PalworldSettings;

  const validate = async () => {
    const result = await settingsApi.validateSettings(submission());
    setIssues(result.issues);
    setMessage(result.valid ? t('settingsComponents.validationPassed') : t('settingsComponents.validationFailed'));
    return result.valid;
  };

  const save = async () => {
    const valid = await validate();
    if (!valid) return;
    try {
      const updates = submission();
      const saved = clearSecrets.size > 0
        ? await settingsApi.updateSettings(updates, Array.from(clearSecrets))
        : await settingsApi.updateSettings(updates);
      setPendingRestart(saved.pending_restart);
      setConfigDraft(saved.draft || null);
      setFormatIssues(saved.format_issues || []);
      setIssues(saved.issues || []);
      setOriginalKeys(new Set(Object.keys(saved.settings)));
      setDirtyKeys(new Set());
      setClearSecrets(new Set());
      setMessage(t('settingsComponents.draftSaved'));
      triggerRefresh();
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  const applyConfigDraft = async () => {
    if (!configDraft) return;
    try {
      const job = await settingsApi.applySettings(configDraft.id);
      setConfigDraft({ ...configDraft, status: 'applying', applied_job_id: job.id });
      setMessage(t('settingsComponents.applyTaskSubmitted'));
      triggerRefresh();
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  return {
    activeFields, activeGroup, applyConfigDraft, clearSecrets, configDraft, dirtyKeys, draft, errorCount, formatIssues,
    groups, issues, loading, originalKeys, path, pendingRestart, save, setActiveGroup,
    setClearSecrets, updateField, validate, version, versionInfo, warningCount,
  };
};
