import React, { useEffect, useState } from 'react';
import { Cat } from 'lucide-react';

const iconBase = '/assets/pals';

const palIconCandidates = (characterID: string): string[] => {
  const normalized = characterID.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!normalized) return [];
  const candidates = [normalized];
  const stripped = normalized
    .replace(/^(boss|predator|gym|raid|summon|tower)_/, '')
    .replace(/(_quest|_otomo|_normal|_2|_3|_hard|_extreme)+$/g, '');
  if (stripped && stripped !== normalized) {
    candidates.push(stripped);
  }
  return candidates.map((key) => `${iconBase}/${encodeURIComponent(key)}.png`);
};

export const PalIcon: React.FC<{ characterID?: string; name: string; className?: string }> = ({ characterID = '', name, className = '' }) => {
  const candidates = palIconCandidates(characterID);
  const candidateKey = candidates.join('|');
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
  }, [candidateKey]);

  const source = candidates[index] || '';

  return (
    <span className={`relative flex shrink-0 items-center justify-center overflow-hidden bg-slate-100 text-slate-400 ${className}`}>
      <Cat size={18} aria-hidden="true" />
      {source && (
        <img
          src={source}
          alt={`${name}图标`}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-contain"
          onError={() => setIndex((current) => current + 1)}
        />
      )}
    </span>
  );
};
