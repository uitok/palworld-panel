import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { Dna, LoaderCircle, LogOut, ShieldCheck } from 'lucide-react';
import { breedSessionApi, type BreedSessionPrincipal } from '../api/breeding';
import { getErrorMessage } from '../api/client';
import { DialogProvider } from '../components/ui/DialogProvider';
import { appConfig } from '../config/defaults';
import { createQueryClient } from '../queryClient';
import { useI18n } from '../i18n';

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

type SessionResult = { attemptKey: string } & ({ principal: BreedSessionPrincipal } | { error: string; invalidIdentity?: boolean });

export default function BreedPortal() {
  const { t } = useI18n();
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
        if (!identity.subject || !identity.qq_id || !identity.player_uid) {
          clearCachedPrincipal();
          setSession({ attemptKey, error: '', invalidIdentity: true });
          return;
        }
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
        <h1>{current ? t('breedPortal.breedingLinkUnavailable') : t('breedPortal.verifyingYourQqBreedingSession')}</h1>
        <p>{current ? (current.invalidIdentity ? t('breedPortal.unableToVerifyTheQq') : current.error || t('breedPortal.thisLinkIsExpiredOr')) : t('breedPortal.verifyingYourSessionAndLoading')}</p>
        {current ? <Link className="pp-button accent" to="/">{t('breedPortal.returnToPanelSignIn')}</Link> : <LoaderCircle className="animate-spin" size={22} />}
      </section>
    </main>
  );
}

function PortalLab({ initialPrincipal, quickQuery }: { initialPrincipal: BreedSessionPrincipal; quickQuery: string }) {
  const { t } = useI18n();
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
        <Link to="/" className="breed-portal-brand"><span><Dna size={18} /></span><strong>{t('breedPortal.palpanelBreedingLab')}</strong></Link>
        <div className="breed-portal-identity">
          <ShieldCheck size={15} />
          <span>{principal.nickname || principal.player_uid}</span>
          <b>{t('breedPortal.points', { points: principal.balance ?? '-' })}</b>
          <Link to="/" replace aria-label={t('breedPortal.endBreedingSession')} onClick={clearCachedPrincipal}><LogOut size={15} /></Link>
        </div>
      </header>
      <main className="breed-portal-content">
        <QueryClientProvider client={client}>
          <DialogProvider>
            <React.Suspense fallback={<div className="breed-portal-loading"><LoaderCircle className="animate-spin" size={22} />{t('breedPortal.loadingBreedingLab')}</div>}>
              <BreedingLab access="session" principal={principal} quickQuery={quickQuery} onBalanceChange={updateBalance} />
            </React.Suspense>
          </DialogProvider>
        </QueryClientProvider>
      </main>
    </div>
  );
}
