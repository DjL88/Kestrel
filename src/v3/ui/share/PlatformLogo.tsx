/**
 * Share: a shape's platform logo, beside its name (never instead of it). V2's matching-stroke social icons
 * (src/v2/ui/icons/BrandIcon.tsx SocialLogo) for Instagram, YouTube, X, LinkedIn, TikTok and Pinterest, and the same
 * simple stroke style for Facebook, Threads, Bluesky, WhatsApp and Snapchat, a print mark for print sizes. Drawn in
 * the text colour (currentColor), so they follow the theme; nothing is fetched.
 */
import type { ReactNode } from 'react';
import { SocialLogo } from '../../../v2/ui/icons/BrandIcon';
import { presetById, type ShareShape, type SocialPlatformId } from '../../../core/shareShapes';

const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

function Extra({ platform, size }: { platform: SocialPlatformId; size: number }) {
  const svg = (children: ReactNode) => <svg width={size} height={size} viewBox="0 0 24 24" {...STROKE} aria-hidden="true">{children}</svg>;
  switch (platform) {
    case 'facebook': return svg(<><circle cx="12" cy="12" r="9" /><path d="M13.5 21v-7.5h2.5M13.5 21v-9.5a2.5 2.5 0 0 1 2.5-2.5h1M10.5 13.5h5" /></>);
    case 'threads': return svg(<path d="M16.5 10.5c-.6-2.6-2.4-4-5-4-3.4 0-5.5 2.4-5.5 5.5S8.1 17.5 11.5 17.5c2.9 0 5-1.6 5-4 0-2.2-1.9-3.3-4.2-3.2-2 .1-3.3 1.1-3.3 2.4 0 1.2 1.1 2 2.6 1.9 2.2-.1 3.4-1.9 3.4-5.1" />);
    case 'bluesky': return svg(<path d="M12 11c-1.8-3.4-5.6-6.6-7.5-5.7-1.6.8-.5 5.6.6 6.6 1.2 1 3 1.1 4.4.7-2.6.6-3.9 2.1-2.4 3.8 2.2 2.4 3.9.2 4.9-2.4 1 2.6 2.7 4.8 4.9 2.4 1.5-1.7.2-3.2-2.4-3.8 1.4.4 3.2.3 4.4-.7 1.1-1 2.2-5.8.6-6.6C17.6 4.4 13.8 7.6 12 11Z" />);
    case 'whatsapp': return svg(<><path d="M4 20l1.3-3.9A8.5 8.5 0 1 1 8.2 19Z" /><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.5-2-1-1 .8a5 5 0 0 1-2.8-2.8l.8-1-1-2Z" /></>);
    case 'snapchat': return svg(<path d="M12 3.5c-2.8 0-4.5 2-4.5 4.6v2.4l-1.8.4c-.6.2-.5.9.1 1.1l1.6.6c-.6 1.6-1.8 2.8-3.4 3.4.3.8 1.4 1 2.4 1.2.2.8.4 1.3 1.1 1.2 1-.1 1.8.1 2.5.6.7.5 1.2.9 2 .9s1.3-.4 2-.9c.7-.5 1.5-.7 2.5-.6.7.1.9-.4 1.1-1.2 1-.2 2.1-.4 2.4-1.2-1.6-.6-2.8-1.8-3.4-3.4l1.6-.6c.6-.2.7-.9.1-1.1l-1.8-.4V8.1c0-2.6-1.7-4.6-4.5-4.6Z" />);
    default: return null;
  }
}

/** A print: a sheet with a picture on it. */
function PrintMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...STROKE} aria-hidden="true">
      <rect x="5" y="3" width="14" height="18" rx="1.5" /><path d="M8 15l3-3 2 2 1.5-1.5L16 15M8 7h8v8H8Z" />
    </svg>
  );
}

export function PlatformLogo({ shape, size = 16 }: { shape: ShareShape; size?: number }) {
  const preset = presetById(shape.preset);
  if (preset?.group === 'print') return <span className="v3-share-logo"><PrintMark size={size} /></span>;
  const platform = preset?.platform;
  if (!platform) return null;
  const v2 = platform === 'instagram' || platform === 'youtube' || platform === 'x' || platform === 'linkedin' || platform === 'tiktok' || platform === 'pinterest';
  return <span className="v3-share-logo">{v2 ? <SocialLogo platform={platform} size={size} /> : <Extra platform={platform} size={size} />}</span>;
}

export function PlatformMark({ platform, size = 18 }: { platform: SocialPlatformId; size?: number }) {
  const v2 = platform === 'instagram' || platform === 'youtube' || platform === 'x' || platform === 'linkedin' || platform === 'tiktok' || platform === 'pinterest';
  return <span className="v3-share-logo">{v2 ? <SocialLogo platform={platform} size={size} /> : <Extra platform={platform} size={size} />}</span>;
}
