import { plural } from '../../../core/locale';

/**
 * Quick add (preview): the words for a photo whose whole original is still being checked after it was added, and for
 * the background check itself. British English, the source for every translation.
 */
export const source = {
  checking: `Checking original`,
  changed: `Original changed`,
  checkingHint: `You can pick, set aside and rate it now. Export and Auto wait until the whole file has been checked.`,
  changedHint: `This file is not the one that was added. Reconnect the original before you edit or export it.`,
  task: (n: number) => plural(n, { one: `Checking 1 original`, other: `Checking ${n} originals` }),
  group: `Checking originals`,
  stage: `Reading the whole original`,
  unreadable: (name: string) => `${name} could not be read, so it is not checked yet. Export waits for it.`,
  waitExport: (n: number) => plural(n, { one: `Checking 1 original first. The export starts when it is done.`, other: `Checking ${n} originals first. The export starts when they are done.` }),
  waitCull: (n: number) => plural(n, { one: `Checking 1 original first. Auto pick starts when it is done.`, other: `Checking ${n} originals first. Auto pick starts when they are done.` }),
  notExported: (names: string) => `Not exported, because the original changed or could not be checked: ${names}.`,
  changedNotice: (name: string) => `${name} is not the file that was added, so Auto did not look at it. Reconnect the original.`,
};
