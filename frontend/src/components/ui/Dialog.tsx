import { useId, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { ModalPortal } from './ModalPortal';
import { useModalFocus } from './useModalFocus';

interface DialogProps {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  showCloseButton?: boolean;
  mobileSheet?: boolean;
}

export function Dialog({ title, description, children, onClose, className = 'max-w-md', showCloseButton, mobileSheet }: DialogProps) {
  const { t } = useI18n();
  const titleID = useId();
  const descriptionID = useId();
  const panel = useModalFocus(onClose);

  return (
    <ModalPortal>
      <div className={`pp-dialog-backdrop fixed inset-0 z-[120] flex justify-center ${mobileSheet ? 'items-end sm:items-center sm:p-4' : 'items-center p-4'}`}>
        <section ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleID} aria-describedby={description != null ? descriptionID : undefined} tabIndex={-1} className={`pp-dialog-panel max-h-[90dvh] w-full overflow-y-auto p-5 ${mobileSheet ? 'rounded-t-2xl sm:rounded-2xl' : 'rounded-xl'} ${className}`}>
          <div className="flex items-center justify-between gap-3">
            <h2 id={titleID} className="text-base font-bold text-slate-900">{title}</h2>
            {showCloseButton && <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700" aria-label={t('common.close')}><X size={18} /></button>}
          </div>
          {description != null && <div id={descriptionID} className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{description}</div>}
          {children}
        </section>
      </div>
    </ModalPortal>
  );
}
