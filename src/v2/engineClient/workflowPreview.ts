import { previewKey, previewOn, setPreview, type PreviewId } from '../../core/previewFeatures';

/**
 * This device's own preview switches for the small workflow extras. They are turned on in Settings → Preview features
 * (the registry is src/core/previewFeatures.ts); each is off unless its switch is on, and an admin flag can also turn
 * the feature on. Nothing is sent anywhere. The keys below are the registry's, kept for the tests and older callers.
 */
export const WORKFLOW_PREVIEW_KEYS = {
  savedViews: previewKey('savedViews'),
  nextToReview: previewKey('nextToReview'),
  /** Culling from stored observations and the Culling Assistant's rule sliders (x-std-rescore, x-std-cull-rules). */
  cullRules: previewKey('cullRules'),
  /** Brand kits in the export dialog (x-workflow-brand, K080). */
  brandKits: previewKey('brandKits'),
  /** Auto leans towards the edits this person keeps, undoes or corrects, learnt on this device (x-spec-personal-style). */
  editStyle: previewKey('editStyle'),
  /** Auto-pilot edits the photos of a new import in the background, best first (src/core/flightModes.ts planAutoBatch). */
  flightBatch: previewKey('flightBatch'),
  /** With flightBatch: Auto-pilot edits photos that have arrived while the import still runs (src/v2/engineClient/liveAutoPilot.ts). */
  flightBatchLive: previewKey('flightBatchLive'),
  /** Tethered shooting over USB in the desktop app (PTP), until it is proven on real cameras. */
  /** Finish my best: one batch that edits the best photos first, then a review (Finish best…, top of the photo strip). */
  finishBest: previewKey('finishBest'),
  /** Store the full original in the cloud with each chosen photo (lossless on another device), until proven with a real account. */
  cloudOriginals: previewKey('cloudOriginals'),
  usbTether: previewKey('usbTether'),
  /** Touch screens: one tap on the photo hides the bars and panels so the photo has the screen; a tap brings them back. */
  tapForPhoto: previewKey('tapForPhoto'),
  /** The phone's two pages (photo grid, then one-photo editor, no filmstrip). Always on in the phone app shell; here for a browser. */
  phoneTwoPages: previewKey('phoneTwoPages'),
  /** Hatched clipping, focus point and the Colour Sense badge drawn on the canvas (read-only advice). */
  onImageAdvice: previewKey('onImageAdvice'),
  /** Closed enhance loop: Auto measures, follows the cited guidance, renders, checks and tweaks, then offers three options (src/core/enhanceLoop.ts). */
  enhanceLoop: previewKey('enhanceLoop'),
  /** Verification chain: specialist proposes, this device confirms, cloud is a quiet third opinion on previews (src/core/verificationTrail.ts). */
  verificationChain: previewKey('verificationChain'),
  /** Open InFlight V3 (v3.html) in this window, in the desktop app too. V3's Back to InFlight V2 switches it off. */
  v3Desktop: previewKey('v3Desktop'),
} satisfies Partial<Record<PreviewId, string>>;

export type WorkflowPreview = keyof typeof WORKFLOW_PREVIEW_KEYS;

export function workflowPreviewOn(name: WorkflowPreview, storage: Pick<Storage, 'getItem'> | null | undefined = typeof localStorage === 'undefined' ? null : localStorage): boolean {
  return previewOn(name, storage);
}

/** The private preview serves V2 at /V2Proto/ and V3 at /V2Proto/v3 (services/v2proto/server.mjs); everywhere else both are at the root. */
const underV2Proto = (pathname: string) => pathname === '/V2Proto' || pathname.startsWith('/V2Proto/');

/** Where InFlight V3 is, beside the page at this path. */
export const v3PageUrl = (pathname: string): string => (underV2Proto(pathname) ? '/V2Proto/v3' : '/v3.html');

/** Where InFlight V2 is, beside the page at this path. */
export const v2PageUrl = (pathname: string): string => (underV2Proto(pathname) ? '/V2Proto/' : '/');

/** Open InFlight V3 in this window (Settings → Preview features → Open InFlight V3). */
export function openV3Preview(): void {
  window.location.assign(v3PageUrl(window.location.pathname));
}

/**
 * Where the desktop app should open at start when it is showing V2 at this path: V3's page while Open InFlight V3 is on,
 * so the choice holds over a restart; null to stay in V2 (switch off, or not the desktop app). V3's Back to InFlight V2
 * switches it off first, so coming back never bounces to V3 again.
 */
export function v3StartPage(pathname: string, desktop: boolean, storage: Pick<Storage, 'getItem'> | null | undefined): string | null {
  return desktop && workflowPreviewOn('v3Desktop', storage) ? v3PageUrl(pathname) : null;
}

/** V3's Back to InFlight V2: switch the preview off, so V2's Settings says Off, and go back to V2. */
export function leaveV3Preview(): void {
  setPreview('v3Desktop', false);
  window.location.assign(v2PageUrl(window.location.pathname));
}
