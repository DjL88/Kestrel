/** Words and icons for a pick's edit status (always a word with the icon, never colour alone). */
import type { V3EditStatus } from '../contract';
import type { IconName } from './Icons';
import { T } from './text';

export function statusWord(status: V3EditStatus): { word: string; icon: IconName } {
  switch (status) {
    case 'queued': return { word: T.statusQueued, icon: 'waiting' };
    case 'developing': return { word: T.statusDeveloping, icon: 'sensor' };
    case 'editing': return { word: T.statusEditing, icon: 'waiting' };
    case 'ready': return { word: T.statusReady, icon: 'tick' };
    case 'left-as-shot': return { word: T.statusLeftAsShot, icon: 'eye' };
    case 'failed': return { word: T.statusFailed, icon: 'warning' };
    default: return { word: T.statusNone, icon: 'waiting' };
  }
}

export const isWorking = (status: V3EditStatus) => status === 'queued' || status === 'developing' || status === 'editing';
