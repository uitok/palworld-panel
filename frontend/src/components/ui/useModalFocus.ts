import { useLayoutEffect, useRef } from 'react';

const openDialogs: HTMLElement[] = [];
const focusable = 'a[href], button, input:not([type="hidden"]), select, textarea, [contenteditable="true"], [tabindex]';

function tabStops(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll<HTMLElement>(focusable)).filter((element) => {
    if (element.tabIndex < 0 || element.matches(':disabled') || element.closest('[hidden], [inert]')) return false;
    for (let ancestor: HTMLElement | null = element; ancestor && ancestor !== dialog; ancestor = ancestor.parentElement) {
      const { display, visibility } = getComputedStyle(ancestor);
      if (display === 'none' || visibility === 'hidden' || visibility === 'collapse') return false;
    }
    return true;
  }).sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));
}

export function useModalFocus<T extends HTMLElement = HTMLElement>(onClose: () => void, open = true) {
  const panel = useRef<T>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);

  useLayoutEffect(() => {
    const dialog = panel.current;
    if (!open || !dialog) return;
    const trigger = document.activeElement;
    openDialogs.push(dialog);

    const isTop = () => openDialogs.at(-1) === dialog;
    const focusInside = () => {
      const stops = tabStops(dialog);
      (stops.find((element) => element.hasAttribute('data-dialog-initial-focus')) ?? stops[0] ?? dialog).focus();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (isTop() && event.target instanceof Node && !dialog.contains(event.target)) focusInside();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTop() || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === 'Tab') {
        const stops = tabStops(dialog);
        const first = stops[0];
        const last = stops.at(-1);
        const active = document.activeElement;
        if (!first || !last) {
          event.preventDefault();
          dialog.focus();
        } else if (!stops.some((element) => element === active) || active === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };

    focusInside();
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      const restoreFocus = isTop();
      openDialogs.splice(openDialogs.indexOf(dialog), 1);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown, true);
      if (restoreFocus && trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [open]);

  return panel;
}
