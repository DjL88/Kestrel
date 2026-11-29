import { plural } from '../../../core/locale';

/**
 * The import timings readout in Settings → Build information (a preview, off by default): how long each step of the
 * last import took on this device, to copy into a report. British English, the source for every translation. The
 * copied table itself stays in fixed English step names, like the build revision, so reports can be compared.
 */
export const source = {
  heading: `Import timings`,
  hint: `How long each step of the last import took on this device, to paste into a report. No photos or file names are included.`,
  none: `Nothing has been imported since the app was opened.`,
  running: (n: number) => plural(n, { one: `An import of ${n} photo is still running. Copying now gives the timings so far.`, other: `An import of ${n} photos is still running. Copying now gives the timings so far.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Last import: ${n} photo added in ${seconds} seconds.`, other: `Last import: ${n} photos added in ${seconds} seconds.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Last import was stopped: ${n} photo added in ${seconds} seconds.`, other: `Last import was stopped: ${n} photos added in ${seconds} seconds.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Last import had problems: ${n} photo added in ${seconds} seconds. Some photos could not be added.`, other: `Last import had problems: ${n} photos added in ${seconds} seconds. Some photos could not be added.` }),
  copy: `Copy import timings`,
  copied: `Import timings copied.`,
  copyFailed: `Could not copy. Select the timings below and copy them.`,
};
