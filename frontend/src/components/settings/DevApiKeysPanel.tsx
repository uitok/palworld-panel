import { useEffect, useRef, useState } from 'react';
import { Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { authApi } from '../../api/auth';
import { useServerStore } from '../../store/useServerStore';
import type { DevelopmentKey } from '../../types';

export const DevApiKeysPanel = ({ setMessage }: { setMessage: (message: string) => void }) => {
  const { session } = useServerStore();
  const [developmentKeys, setDevelopmentKeys] = useState<DevelopmentKey[]>([]);
  const [developmentKeyName, setDevelopmentKeyName] = useState('本机自动化');
  const [revealedDevelopmentKey, setRevealedDevelopmentKey] = useState('');
  const [developmentKeysBusy, setDevelopmentKeysBusy] = useState(false);
  const revision = useRef(0);
  const changedKeys = useRef(new Map<string, number>());

  useEffect(() => {
    let active = true;
    const requestedAt = revision.current;
    void authApi.listKeys()
      .then((keys) => {
        if (!active) return;
        // Keep local creates and revocations newer than the fetched snapshot.
        const changedDuringRequest = new Set(
          [...changedKeys.current].filter(([, changedAt]) => changedAt > requestedAt).map(([id]) => id),
        );
        setDevelopmentKeys((current) => [
          ...current.filter((key) => changedDuringRequest.has(key.id)),
          ...keys.filter((key) => !changedDuringRequest.has(key.id)),
        ]);
      })
      .catch((error) => {
        if (active) setMessage(getErrorMessage(error));
      });
    return () => { active = false; };
  }, [session, setMessage]);

  const createDevelopmentKey = async () => {
    if (!developmentKeyName.trim()) return;
    setDevelopmentKeysBusy(true);
    try {
      const key = await authApi.createKey(developmentKeyName.trim());
      changedKeys.current.set(key.id, ++revision.current);
      setRevealedDevelopmentKey(key.token || '');
      setDevelopmentKeys((current) => [key, ...current.filter((existing) => existing.id !== key.id)]);
      setMessage('开发密钥已创建，请立即保存；关闭后无法再次查看完整值');
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setDevelopmentKeysBusy(false);
    }
  };

  const revokeDevelopmentKey = async (id: string) => {
    setDevelopmentKeysBusy(true);
    try {
      await authApi.revokeKey(id);
      changedKeys.current.set(id, ++revision.current);
      setDevelopmentKeys((current) => current.map((key) => key.id === id ? { ...key, revoked_at: new Date().toISOString() } : key));
      setMessage('开发密钥已撤销');
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setDevelopmentKeysBusy(false);
    }
  };

  return (
    <section className="border-y border-slate-100 bg-white py-5 sm:py-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-[15px] font-bold text-slate-800"><KeyRound size={17} className="text-sky-500" />开发密钥</div>
          <p className="mt-1 text-[11px] font-semibold text-slate-400">用于脚本和 API 客户端，拥有管理员权限。</p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <input
            type="text"
            value={developmentKeyName}
            onChange={(event) => setDevelopmentKeyName(event.target.value)}
            maxLength={64}
            aria-label="开发密钥名称"
            className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none sm:w-52"
          />
          <button type="button" onClick={() => void createDevelopmentKey()} disabled={developmentKeysBusy || !developmentKeyName.trim()} className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-40">
            <Plus size={14} />创建
          </button>
        </div>
      </div>

      {revealedDevelopmentKey && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <code className="min-w-0 flex-1 break-all text-xs font-semibold text-amber-900">{revealedDevelopmentKey}</code>
          <button type="button" title="复制开发密钥" aria-label="复制开发密钥" onClick={() => void navigator.clipboard.writeText(revealedDevelopmentKey)} className="shrink-0 rounded-lg p-2 text-amber-700 hover:bg-amber-100">
            <Copy size={15} />
          </button>
        </div>
      )}

      <div className="mt-4 divide-y divide-slate-100 border-y border-slate-100">
        {developmentKeys.length === 0 ? (
          <p className="py-5 text-center text-xs font-semibold text-slate-400">尚未创建开发密钥</p>
        ) : developmentKeys.map((key) => (
          <div key={key.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-slate-700">{key.name}</p>
              <p className="mt-0.5 font-mono text-[10px] font-semibold text-slate-400">{key.prefix}... · {key.revoked_at ? '已撤销' : '有效'}</p>
            </div>
            {!key.revoked_at && (
              <button type="button" title="撤销开发密钥" aria-label={`撤销 ${key.name}`} onClick={() => void revokeDevelopmentKey(key.id)} disabled={developmentKeysBusy} className="shrink-0 rounded-lg p-2 text-rose-500 hover:bg-rose-50 disabled:opacity-40">
                <Trash2 size={15} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
};
