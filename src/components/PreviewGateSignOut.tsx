import { onPreviewPages, signOutOfPreview } from '../providers/previewGateSignIn';

/**
 * Beside "Sign out", on the private preview's pages only: sign out of the account here and of the preview's Google gate,
 * which then shows its own sign-in page. Elsewhere (the public site, the desktop and phone apps) it renders nothing.
 */
export function PreviewGateSignOut({ className }: { className: string }) {
  if (!onPreviewPages()) return null;
  return (
    <button type="button" className={className} onClick={() => void signOutOfPreview()} data-testid="preview-sign-out">
      Sign out of the preview too
    </button>
  );
}
