import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { Dna, LoaderCircle, LogOut, ShieldCheck } from 'lucide-react';
import { breedSessionApi, type BreedSessionPrincipal } from '../api/breeding';
import { getErrorMessage } from '../api/client';
import { DialogProvider } from '../components/ui/DialogProvider';
import { appConfig } from '../config/defaults';
import { createQueryClient } from '../queryClient';

const BreedingLab = React.lazy(() => import('./BreedingLab').then((module) => ({ default: module.BreedingLab })));

const principalKey = `${appConfig.storagePrefix}:portal:breeding:principal`;
const legacyPrincipalKey = 'palpanel_breed_principal';

interface TicketExchange {
  subscribers: number;
  result: Promise<BreedSessionPrincipal | null>;
}

const exchangeRequests = new Map<string, TicketExchange>();
let exchangeTail = Promise.resolve();

function subscribeToExchange(ticket: string) {
  // Keep one request per ticket, including across StrictMode effect replays.
  let exchange = exchangeRequests.get(ticket);
  if (!exchange) {
    const queued: TicketExchange = {
      subscribers: 0,
      // Only start still-relevant exchanges and wait for any in-flight cookie to settle.
      result: exchangeTail.then(() => queued.subscribers > 0 ? breedSessionApi.exchange(ticket) : null),
    };
    const forget = () => { exchangeRequests.delete(ticket); };
    exchangeTail = queued.result.then(forget, forget);
    exchangeRequests.set(ticket, queued);
    exchange = queued;
  }

  const subscribed = exchange;
  subscribed.subscribers++;
  return {
    result: subscribed.result,
    unsubscribe: () => { subscribed.subscribers--; },
  };
}

const clearCachedPrincipal = () => {
  try {
    sessionStorage.removeItem(principalKey);
    sessionStorage.removeItem(legacyPrincipalKey);
  } catch {
    // Storage may be unavailable.
  }
};

const savePrincipal = (principal: BreedSessionPrincipal) => {
  try {
    sessionStorage.setItem(principalKey, JSON.stringify(principal));
    sessionStorage.removeItem(legacyPrincipalKey);
  } catch {
    // Storage may be unavailable.
  }
};

const cachedPrincipal = (): BreedSessionPrincipal | null => {
  try {
    const raw = sessionStorage.getItem(principalKey) ?? sessionStorage.getItem(legacyPrincipalKey);
    if (!raw) return null;
    const { subject, qq_id, player_uid, nickname, balance } = JSON.parse(raw) as Partial<BreedSessionPrincipal>;
    if (typeof subject !== 'string' || typeof qq_id !== 'string' || typeof player_uid !== 'string') return null;
    return {
      subject, qq_id, player_uid,
      nickname: typeof nickname === 'string' ? nickname : undefined,
      balance: typeof balance === 'number' ? balance : undefined,
    };
  } catch {
    return null;
  }
};

type SessionResult = { attemptKey: string } & ({ principal: BreedSessionPrincipal } | { error: string });

export default function BreedPortal() {
  const { pathname, search, hash, key } = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(search);
  const quickQuery = params.get('quick') || '';
  const incomingTicket = params.get('ticket');
  const [scrubbed, setScrubbed] = useState({ attemptKey: '', ticket: '' });
  const ticket = incomingTicket ?? scrubbed.ticket;
  const attemptKey = incomingTicket === null ? scrubbed.attemptKey : key;
  const [session, setSession] = useState<SessionResult | null>(null);

  useEffect(() => {
    const currentParams = new URLSearchParams(search);
    if (!currentParams.has('ticket')) return;
    setScrubbed({ attemptKey: key, ticket: currentParams.get('ticket') ?? '' });
    currentParams.delete('ticket');
    const remaining = currentParams.toString();
    void navigate({ pathname, search: remaining ? `?${remaining}` : '', hash }, { replace: true });
  }, [pathname, search, hash, key, navigate]);

  useEffect(() => {
    const cached = cachedPrincipal();
    if (!ticket && !cached) {
      setSession({ attemptKey, error: '' });
      return;
    }

    let active = true;
    const exchange = ticket ? subscribeToExchange(ticket) : undefined;
    const request = exchange?.result ?? exchangeTail.then(() => active ? breedSessionApi.me() : null);
    void request
      .then((identity) => {
        if (!active || !identity) return;
        if (!identity.subject || !identity.qq_id || !identity.player_uid) throw new Error('无法验证 QQ 配种会话。');
        const samePrincipal = cached?.subject === identity.subject && cached?.qq_id === identity.qq_id && cached?.player_uid === identity.player_uid;
        const principal = !ticket && samePrincipal ? { ...cached, ...identity } : identity;
        savePrincipal(principal);
        setSession({ attemptKey, principal });
      })
      .catch((reason) => {
        if (!active) return;
        clearCachedPrincipal();
        setSession({ attemptKey, error: getErrorMessage(reason) });
      });
    return () => {
      active = false;
      exchange?.unsubscribe();
    };
  }, [attemptKey, ticket]);

  const current = incomingTicket === null && session?.attemptKey === attemptKey ? session : null;
  if (current && 'principal' in current) return <PortalLab key={attemptKey} initialPrincipal={current.principal} quickQuery={quickQuery} />;

  return (
    <main className="breed-portal-gate">
      <section className="pp-card">
        <span className="breed-portal-mark"><Dna size={24} /></span>
        <h1>{current ? '配种链接不可用' : '正在验证 QQ 配种会话'}</h1>
        <p>{current ? current.error || '链接已过期或已经使用，请回到 QQ 群重新发送 /pz。' : '正在验证你的会话并加载你的帕鲁数据。'}</p>
        {current ? <Link className="pp-button accent" to="/">返回面板登录</Link> : <LoaderCircle className="animate-spin" size={22} />}
      </section>
    </main>
  );
}

function PortalLab({ initialPrincipal, quickQuery }: { initialPrincipal: BreedSessionPrincipal; quickQuery: string }) {
  const [principal, setPrincipal] = useState(initialPrincipal);
  const [client] = useState(createQueryClient);

  const updateBalance = (balance: number) => {
    const updated = { ...principal, balance };
    savePrincipal(updated);
    setPrincipal(updated);
  };

  return (
    <div className="breed-portal-shell">
      <header className="breed-portal-header">
        <Link to="/" className="breed-portal-brand"><span><Dna size={18} /></span><strong>PalPanel 配种实验室</strong></Link>
        <div className="breed-portal-identity">
          <ShieldCheck size={15} />
          <span>{principal.nickname || principal.player_uid}</span>
          <b>{principal.balance ?? '-'} 积分</b>
          <Link to="/" replace aria-label="退出配种会话" onClick={clearCachedPrincipal}><LogOut size={15} /></Link>
        </div>
      </header>
      <main className="breed-portal-content">
        <QueryClientProvider client={client}>
          <DialogProvider>
            <React.Suspense fallback={<div className="breed-portal-loading"><LoaderCircle className="animate-spin" size={22} />正在加载配种实验室...</div>}>
              <BreedingLab access="session" principal={principal} quickQuery={quickQuery} onBalanceChange={updateBalance} />
            </React.Suspense>
          </DialogProvider>
        </QueryClientProvider>
      </main>
    </div>
  );
}
