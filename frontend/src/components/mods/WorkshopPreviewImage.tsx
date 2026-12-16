import { FileArchive } from 'lucide-react';
import { useEffect, useState } from 'react';
import { currentApiBaseUrl } from '../../api/client';

const STEAM_PREVIEW_HOSTS = new Set([
  'images.steamusercontent.com',
  'steamuserimages-a.akamaihd.net',
  'steamcdn-a.akamaihd.net',
  'shared.akamai.steamstatic.com',
  'shared.fastly.steamstatic.com',
  'clan.fastly.steamstatic.com',
  'cdn.akamai.steamstatic.com',
  'cdn.cloudflare.steamstatic.com',
  'avatars.steamstatic.com',
  'community.akamai.steamstatic.com',
  'community.cloudflare.steamstatic.com',
  'community.fastly.steamstatic.com',
]);

export function resolveWorkshopPreviewUrl(rawUrl?: string): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && STEAM_PREVIEW_HOSTS.has(parsed.hostname.toLowerCase())) {
      return `${currentApiBaseUrl()}/mods/workshop/preview?url=${encodeURIComponent(trimmed)}`;
    }
  } catch {
    return trimmed;
  }
  return trimmed;
}

export function WorkshopPreviewImage({
  src,
  className,
  iconSize = 36,
}: {
  src?: string;
  className?: string;
  iconSize?: number;
}) {
  const resolved = resolveWorkshopPreviewUrl(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolved]);

  if (!resolved || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-100 text-slate-300">
        <FileArchive size={iconSize} />
      </div>
    );
  }

  return (
    <img
      src={resolved}
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
