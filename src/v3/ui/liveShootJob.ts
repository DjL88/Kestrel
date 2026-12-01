/**
 * Shoot tethered in the Jobs bar (pure, tested without a browser): while a live shoot runs it is a running job that
 * says what is happening and how the connection stands, in words ("Frames: 12 · Connected · waiting for the next
 * shot"), with its own Stop; when it ends, a receipt says how many frames arrived and where they are saved.
 */
import type { LiveShootState } from '../../core/liveShoot';
import { percentOf, type JobsView, type Receipt, type ShellJob } from './jobs';
import { T, say } from './text';

/** What the shoot is named by: the camera (USB), camera Wi-Fi, or the watched folder. */
export function liveShootName(state: LiveShootState): string {
  if ((state.source === 'usb' || state.source === 'wifi') && state.camera) return state.camera;
  if (state.source === 'ftp') return T.tetherFtpName;
  return state.folder;
}

/** Where the connection stands, in words. */
export function liveShootConnection(state: LiveShootState): string {
  switch (state.connection) {
    case 'starting': return T.tetherConnecting;
    case 'lost': return state.lostReason ? say('tetherLost', { reason: state.lostReason }) : T.tetherFolderLost;
    case 'receiving':
      if (state.fetching) return say('tetherFetching', { name: state.fetching.name });
      return say('tetherArriving', { count: state.arriving });
    default: return state.source === 'usb' || state.source === 'wifi' ? T.tetherWaiting : T.tetherWaitingFolder;
  }
}

export function liveShootStatus(state: LiveShootState): string {
  return `${say('tetherFrames', { count: state.frames })} · ${liveShootConnection(state)}`;
}

export function liveShootJob(state: LiveShootState, onStop: () => void): ShellJob {
  const fetching = state.fetching;
  const total = fetching && fetching.total > 0 && fetching.total !== 0xffffffff ? fetching.total : 0;
  return {
    id: 'live-shoot',
    title: say('tetherJobNamed', { name: liveShootName(state) }),
    state: state.connection === 'receiving' ? 'running' : 'waiting',
    // The bar shows the frame being fetched; between frames there is nothing to count (a shoot has no end).
    done: total ? Math.min(fetching!.received, total) : 0,
    total,
    status: liveShootStatus(state),
    word: total ? say('jobPercent', { value: percentOf(fetching!.received, total) }) : T.tetherLiveWord,
    onStop,
  };
}

export function liveShootReceipt(state: LiveShootState): Receipt {
  const where = state.folderPath ?? state.folder;
  return {
    id: `live-shoot-${state.startedAt}`,
    title: T.tetherEnded,
    summary: `${say('tetherJobNamed', { name: liveShootName(state) })} · ${say('tetherFrames', { count: state.frames })}`,
    notes: [say('tetherSavingTo', { folder: where })],
    items: [],
    failed: false,
    ...(state.folderPath ? { reveal: state.folderPath } : {}),
  };
}

/** The Jobs view with the live shoot's running job first, and the ended shoots' receipts first among the receipts. */
export function withLiveShoot(view: JobsView, running: ShellJob | null, ended: readonly Receipt[]): JobsView {
  if (!running && ended.length === 0) return view;
  return { running: running ? [running, ...view.running] : view.running, receipts: [...ended, ...view.receipts] };
}
