import { useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { Dialog } from './Dialog';

export interface ConfirmOptions {
  message: ReactNode;
  title?: string;
  confirmationPhrase?: string;
}

export function ConfirmationPhraseInput({ phrase, value, onChange, label, disabled }: {
  phrase: string;
  value: string;
  onChange: (value: string) => void;
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <label className="block text-xs font-semibold text-slate-600">
      {label ?? t('dialogs.typePhrase', { phrase })}
      <input aria-label={label} type="text" autoComplete="off" spellCheck={false} placeholder={label ? phrase : undefined} data-dialog-initial-focus
        className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-sm"
        value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

export function ConfirmDialog({ message, title, confirmationPhrase, confirmText, mobileSheet, onConfirm, onCancel }: ConfirmOptions & {
  confirmText?: string;
  mobileSheet?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const matches = confirmationPhrase === undefined || value === confirmationPhrase;
  return (
    <Dialog title={title ?? t('dialogs.confirmTitle')} description={message} onClose={onCancel} mobileSheet={mobileSheet}>
      <form className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); if (matches) onConfirm(); }}>
        {confirmationPhrase !== undefined && <ConfirmationPhraseInput phrase={confirmationPhrase} value={value} onChange={setValue} />}
        <div className="flex justify-end gap-2">
          <button type="button" className="pp-button" data-dialog-initial-focus onClick={onCancel}>{t('common.cancel')}</button>
          <button type="submit" className={confirmationPhrase === undefined ? 'pp-button accent' : 'rounded-lg bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-40'} disabled={!matches}>{confirmText ?? t('common.confirm')}</button>
        </div>
      </form>
    </Dialog>
  );
}
