import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

let portalCount = 0;
let previousOverflow = '';

export const ModalPortal: React.FC<React.PropsWithChildren> = ({ children }) => {
  useEffect(() => {
    if (portalCount++ === 0) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    return () => {
      if (--portalCount === 0) document.body.style.overflow = previousOverflow;
    };
  }, []);

  return createPortal(children, document.body);
};
