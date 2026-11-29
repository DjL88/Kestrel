import { plural } from '../../../core/locale';

/**
 * Quick add (preview): the words for a photo whose whole original is still being checked after it was added, and for
 * the background check itself. British English, the source for every translation.
 */
export const source = {
  checking: `Checking original`,
  changed: `Original changed`,
  unchecked: `Not checked yet`,
  checkingHint: `You can pick, set aside and rate it now. Export and Auto wait until the whole file has been checked.`,
  changedHint: `This file is not the one that was added. To work on it, remove this photo and add the file again.`,
  uncheckedHint: `The whole file has not been checked. Export and Auto check it first, and leave it out if it cannot be read.`,
  task: (n: number) => plural(n, { one: `Checking 1 original`, other: `Checking ${n} originals` }),
  group: `Checking originals`,
  stage: `Reading the whole original`,
  unreadable: (name: string) => `${name} could not be read, so it is not checked yet. It is not exported until it is checked.`,
  waitExport: (n: number) => plural(n, { one: `Checking 1 original first. The export starts when it is done.`, other: `Checking ${n} originals first. The export starts when they are done.` }),
  waitCull: (n: number) => plural(n, { one: `Checking 1 original first. Auto pick starts when it is done.`, other: `Checking ${n} originals first. Auto pick starts when they are done.` }),
  waitAuto: `Checking this original first. Auto starts when it is done.`,
  /** A short list of file names, then how many more there are. */
  someNames: (names: string, more: number) => (more > 0 ? `${names} and ${more} more` : names),
  notExported: (n: number, names: string) => plural(n, {
    one: `1 photo was not exported, because its original changed or could not be checked: ${names}.`,
    other: `${n} photos were not exported, because their originals changed or could not be checked: ${names}.`,
  }),
  nothingExported: (n: number, names: string) => plural(n, {
    one: `Nothing was exported, because the original changed or could not be checked: ${names}.`,
    other: `Nothing was exported, because the originals changed or could not be checked: ${names}.`,
  }),
  leftForReview: (n: number) => plural(n, {
    one: `1 photo was left for review, because its original is not checked yet.`,
    other: `${n} photos were left for review, because their originals are not checked yet.`,
  }),
  changedNotice: (name: string) => `${name} is not the file that was added, so Auto did not look at it. Remove it and add the file again.`,
  reconnectChanged: (n: number) => plural(n, {
    one: `This photo's original changed after it was added, so it cannot be reconnected. Remove it and add the file again.`,
    other: `${n} photos' originals changed after they were added, so they cannot be reconnected. Remove them and add the files again.`,
  }),
};
