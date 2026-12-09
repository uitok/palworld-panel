import { useId, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { Dialog } from './Dialog';

export interface PromptOptions {
  message: ReactNode;
  title?: string;
  defaultValue?: string;
}

export function PromptDialog({ message, title, defaultValue = '', onSubmit, onCancel }: PromptOptions & {
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const inputID = useId();
  const [value, setValue] = useState(defaultValue);
  return (
    <Dialog title={title ?? t('dialogs.promptTitle')} onClose={onCancel}>
      <form className="mt-3 space-y-4" onSubmit={(event) => { event.preventDefault(); onSubmit(value); }}>
        <label htmlFor={inputID} className="block text-sm leading-6 text-slate-600">{message}</label>
        <input id={inputID} value={value} onChange={(event) => setValue(event.target.value)} data-dialog-initial-focus
          className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
        <div className="flex justify-end gap-2">
          <button type="button" className="pp-button" onClick={onCancel}>{t('common.cancel')}</button>
          <button type="submit" className="pp-button accent">{t('common.confirm')}</button>
        </div>
      </form>
    </Dialog>
  );
}
