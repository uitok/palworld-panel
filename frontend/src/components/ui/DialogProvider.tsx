import { useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { ConfirmDialog, type ConfirmOptions } from './ConfirmDialog';
import { PromptDialog, type PromptOptions } from './PromptDialog';
import { DialogContext } from './useDialogs';

type DialogRequest =
  | { id: number; kind: 'confirm'; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { id: number; kind: 'prompt'; options: PromptOptions; resolve: (value: string | null) => void };

export function DialogProvider({ children }: PropsWithChildren) {
  const [request, setRequest] = useState<DialogRequest | null>(null);
  const active = useRef<DialogRequest | null>(null);
  const nextID = useRef(0);

  const actions = useMemo(() => ({
    confirm: (options: ConfirmOptions) => new Promise<boolean>((resolve) => {
      if (active.current) { resolve(false); return; }
      active.current = { id: nextID.current++, kind: 'confirm', options, resolve };
      setRequest(active.current);
    }),
    prompt: (options: PromptOptions) => new Promise<string | null>((resolve) => {
      if (active.current) { resolve(null); return; }
      active.current = { id: nextID.current++, kind: 'prompt', options, resolve };
      setRequest(active.current);
    }),
  }), []);

  useEffect(() => () => {
    const pending = active.current;
    active.current = null;
    if (pending?.kind === 'confirm') pending.resolve(false);
    if (pending?.kind === 'prompt') pending.resolve(null);
  }, []);

  const finish = (id: number, result: boolean | string | null) => {
    const pending = active.current;
    if (!pending || pending.id !== id) return;
    active.current = null;
    setRequest(null);
    if (pending.kind === 'confirm') pending.resolve(result === true);
    else pending.resolve(typeof result === 'string' ? result : null);
  };

  return (
    <DialogContext value={actions}>
      {children}
      {request?.kind === 'confirm' && <ConfirmDialog key={request.id} {...request.options} onConfirm={() => finish(request.id, true)} onCancel={() => finish(request.id, false)} />}
      {request?.kind === 'prompt' && <PromptDialog key={request.id} {...request.options} onSubmit={(value) => finish(request.id, value)} onCancel={() => finish(request.id, null)} />}
    </DialogContext>
  );
}
