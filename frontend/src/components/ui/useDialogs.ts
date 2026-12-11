import { createContext, useContext } from 'react';
import type { ConfirmOptions } from './ConfirmDialog';
import type { PromptOptions } from './PromptDialog';

interface DialogActions {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
}

export const DialogContext = createContext<DialogActions | null>(null);

export function useDialogs() {
  const actions = useContext(DialogContext);
  if (!actions) throw new Error('useDialogs requires a DialogProvider');
  return actions;
}
