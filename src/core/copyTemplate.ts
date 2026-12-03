import { safeExportName } from './exportPlace';
import { originalCopyFilename } from './originalCopyExport';

/**
 * Copy to (owner, 1 Dec 2026): "Do not move. Save copy to ../{projectName}", so photos stay readable after the camera
 * or card is disconnected. Pure rules: where a copy goes (a folder template with tokens), which name it gets (never an
 * existing one), when a copy counts (only once verified), and when a card is safe to format (only when every photo
 * on it has a verified copy at every destination).
 *
 * The source is never moved, renamed or deleted. The destination kinds and per-service path rules are
 * `copyDestination.ts` (integrations lane); this file only builds relative paths and decides.
 */

export type OriginalsPolicy = 'leave' | 'copy';
/** Where the photos come from, for the default: a card or a tether is copied (that is the point there); a fixed disk is left. */
export type SourceKind = 'tether' | 'removable' | 'fixed' | 'network' | 'unknown';

export function defaultOriginalsPolicy(source: SourceKind): OriginalsPolicy {
  return source === 'tether' || source === 'removable' ? 'copy' : 'leave';
}

export const TEMPLATE_TOKENS = ['projectName', 'date', 'yyyy', 'mm', 'dd', 'camera', 'cardLabel'] as const;
export type TemplateToken = (typeof TEMPLATE_TOKENS)[number];

export interface TemplateValues {
  projectName: string;
  /** When the photo was taken (or, unknown, when it was copied). */
  taken: Date;
  camera?: string | null;
  cardLabel?: string | null;
}

const FALLBACK: Record<TemplateToken, string> = { projectName: 'Untitled project', date: '', yyyy: '', mm: '', dd: '', camera: 'Unknown camera', cardLabel: 'Card' };

/** One folder name made safe on every system: no separators, no reserved names, no trailing dots or spaces. */
export function safeSegment(text: string, fallback: string): string {
  const plain = text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[.\s-]+/, '').replace(/[.\s]+$/, '');
  if (!plain) return fallback;
  const cleaned = safeExportName(plain).replace(/^[.\s-]+/, '').replace(/[.\s]+$/, '').slice(0, 120);
  if (!cleaned || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) return fallback;
  return cleaned;
}

export class TemplateError extends Error {
  constructor(message: string, readonly unknownPart?: string) { super(message); this.name = 'TemplateError'; }
}

export interface ExpandedTemplate {
  /** How many folders up from the source folder it starts ('../' at the start). 0 = from the destination's root. */
  up: number;
  /** The folders under that, each one safe. */
  segments: string[];
}

/**
 * A folder template such as `../{projectName}` or `{yyyy}/{yyyy}-{mm}-{dd} {projectName}`. Tokens become safe folder
 * names (so a value can never add a separator or climb out); `..` is allowed only at the start, and only where
 * `allowUp` (a folder or NAS, relative to the photo's own folder).
 */
export function expandTemplate(template: string, values: TemplateValues, options: { allowUp: boolean }): ExpandedTemplate {
  const parts = template.replace(/\\/g, '/').split('/').map((part) => part.trim()).filter((part) => part && part !== '.');
  let up = 0;
  while (parts[0] === '..') { up++; parts.shift(); }
  if (up && !options.allowUp) throw new TemplateError('A folder relative to the photo (../) only works for a folder on this computer or a NAS.');
  if (up > 2) throw new TemplateError('Copy to may go up at most two folders from the photo.');
  if (parts.includes('..')) throw new TemplateError('".." can only come at the start of the folder.');
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = values.taken;
  const raw: Record<TemplateToken, string> = {
    projectName: values.projectName,
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    yyyy: String(date.getFullYear()), mm: pad(date.getMonth() + 1), dd: pad(date.getDate()),
    camera: values.camera ?? '', cardLabel: values.cardLabel ?? '',
  };
  const segments = parts.map((part) => {
    const filled = part.replace(/\{(\w+)\}/g, (whole, name: string) => {
      if (!(TEMPLATE_TOKENS as readonly string[]).includes(name)) throw new TemplateError(`Unknown part ${whole}. Use ${TEMPLATE_TOKENS.map((t) => `{${t}}`).join(', ')}.`, whole);
      const token = name as TemplateToken;
      return safeSegment(raw[token], FALLBACK[token]);
    });
    return safeSegment(filled, 'Copies');
  });
  if (!segments.length && !up) throw new TemplateError('Choose a folder for the copies.');
  return { up, segments };
}

/** The folder a relative template lands in, from the photo's own folder (desktop paths, either separator). */
export function resolveFrom(sourceFolder: string, expanded: ExpandedTemplate): string {
  const sep = sourceFolder.includes('\\') && !sourceFolder.includes('/') ? '\\' : '/';
  const base = sourceFolder.replace(/[\\/]+$/, '').split(/[\\/]/);
  if (expanded.up >= base.length) throw new TemplateError('That folder would be above the top of the drive.');
  return [...base.slice(0, base.length - expanded.up), ...expanded.segments].join(sep);
}

/**
 * The name a copy gets: the original's own name when it is free, else "name (2).ext", "name (3).ext"…. An existing
 * file is never overwritten; one already holding the very same bytes counts as copied (see `copyOutcome`).
 */
export function freeCopyName(name: string, taken: ReadonlySet<string>): string {
  const safe = originalCopyFilename(name);
  const lower = new Set([...taken].map((entry) => entry.toLowerCase()));
  if (!lower.has(safe.toLowerCase())) return safe;
  const dot = safe.lastIndexOf('.');
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  throw new TemplateError('Too many files with this name in the folder.');
}

export interface CopyRecord {
  /** The source, as the project knows it (path or key). */
  source: string;
  sourceSha256: string;
  size: number;
  destination: string;
  /** Where the copy is, once there. */
  copyPath: string | null;
  /** The copy's bytes were read back (or the service's own hash checked) and match the source. */
  verified: boolean;
}

/** A copy counts only when its read-back hash and size match the source's. */
export function copyOutcome(source: { sha256: string; size: number }, copy: { sha256: string; size: number } | null): 'verified' | 'mismatch' | 'missing' {
  if (!copy) return 'missing';
  return copy.size === source.size && copy.sha256.toLowerCase() === source.sha256.toLowerCase() ? 'verified' : 'mismatch';
}

/** Where the project should read this photo from: the first verified copy, else the source itself (never a half copy). */
export function readFrom(source: string, records: readonly CopyRecord[]): string {
  return records.find((record) => record.source === source && record.verified && record.copyPath)?.copyPath ?? source;
}

/**
 * A card is safe to format only when every photo on it has a verified copy at every destination chosen (the main one
 * and the backup). Anything less says which are still missing, so nothing is lost by formatting early.
 */
export function safeToFormat(cardPhotos: readonly string[], destinations: readonly string[], records: readonly CopyRecord[]): { safe: boolean; missing: number } {
  if (!cardPhotos.length || !destinations.length) return { safe: false, missing: cardPhotos.length };
  let missing = 0;
  for (const photo of cardPhotos) {
    const ok = destinations.every((destination) => records.some((record) => record.source === photo && record.destination === destination && record.verified));
    if (!ok) missing++;
  }
  return { safe: missing === 0, missing };
}

/**
 * What kind of place a photo is in, from its path alone: a camera card (or a camera) is recognised by its DCIM folder,
 * the layout every camera writes (DCF); a network share by its \\server or smb:// start. Anything else is not known,
 * and is left where it is unless the person chose "Always copy".
 */
export function sourceKindOfPath(path: string): SourceKind {
  if (/(^|[\\/])DCIM([\\/]|$)/i.test(path)) return 'removable';
  if (/^(\\\\|\/\/|smb:\/\/|afp:\/\/)/i.test(path)) return 'network';
  return 'unknown';
}

export interface CopyToSettings {
  /** The preview switch: off, nothing is ever copied and every path is as before. */
  on: boolean;
  /** auto: copy from cards and tethered cameras; always: copy everything added; leave: never copy. */
  originals: 'auto' | 'always' | 'leave';
  /** The folder copies go under (a folder on this computer or a mounted NAS); null until chosen. */
  root: string | null;
  /** The folder template under it (or relative to the photo, starting ../). */
  template: string;
  /** A second, backup folder, copied the same way; null for none. */
  backupRoot: string | null;
  /**
   * Or a drive for the backup copy (the integrations lane's driveWriter.ts), in its "InFlight copies" folder. The main copy
   * stays on this computer or a mounted NAS, so the project can read it with the card unplugged. Null for none.
   */
  backupDrive: BackupDrive | null;
}

export type BackupDrive = 'dropbox' | 'onedrive' | 'googledrive';
export const BACKUP_DRIVES: readonly BackupDrive[] = ['dropbox', 'onedrive', 'googledrive'];
/** The folder a drive's copies go in, at the top of the drive (InFlight sees only what it made on Google Drive). */
export const DRIVE_COPY_FOLDER = 'InFlight copies';

export const DEFAULT_COPY_TO: CopyToSettings = { on: false, originals: 'auto', root: null, template: '{yyyy}/{date} {projectName}', backupRoot: null, backupDrive: null };
export const COPY_TO_KEY = 'kestrel.copyTo.v1';

export function readCopyTo(storage: Pick<Storage, 'getItem'> | null): CopyToSettings {
  try {
    const saved = JSON.parse(storage?.getItem(COPY_TO_KEY) ?? 'null') as Partial<CopyToSettings> | null;
    if (!saved || typeof saved !== 'object') return { ...DEFAULT_COPY_TO };
    const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() && value.length <= max ? value : null);
    return {
      on: saved.on === true,
      originals: saved.originals === 'always' || saved.originals === 'leave' ? saved.originals : 'auto',
      root: text(saved.root, 1000),
      template: text(saved.template, 200) ?? DEFAULT_COPY_TO.template,
      backupRoot: text(saved.backupRoot, 1000),
      backupDrive: (BACKUP_DRIVES as readonly unknown[]).includes(saved.backupDrive) ? saved.backupDrive as BackupDrive : null,
    };
  } catch { return { ...DEFAULT_COPY_TO }; }
}

export function saveCopyTo(storage: Pick<Storage, 'setItem'> | null, settings: CopyToSettings): void {
  try { storage?.setItem(COPY_TO_KEY, JSON.stringify(settings)); } catch { /* not kept: still used for this session */ }
}

/** Should this photo be copied before the project reads it? */
export function shouldCopy(settings: CopyToSettings, kind: SourceKind): boolean {
  if (!settings.on || settings.originals === 'leave') return false;
  if (settings.originals === 'always') return true;
  return defaultOriginalsPolicy(kind) === 'copy';
}

/** The folder a photo's copy goes in: under the copy folder, or relative to the photo's own folder (../). */
export function copyFolderFor(settings: Pick<CopyToSettings, 'root' | 'template'>, root: string | null, sourcePath: string, values: TemplateValues): string {
  const relative = settings.template.trim().replace(/\\/g, '/').startsWith('..');
  const expanded = expandTemplate(settings.template, values, { allowUp: relative });
  const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '');
  if (expanded.up) return resolveFrom(folderOf(sourcePath), expanded);
  if (!root) throw new TemplateError('Choose a folder for the copies in Settings.');
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  return [root.replace(/[\\/]+$/, ''), ...expanded.segments].join(sep);
}

/**
 * Where a photo's backup copy goes on a drive: the drive's "InFlight copies" folder, then the template's folders. A
 * template relative to the photo (../) means nothing on a drive, so the standard one is used there.
 */
export function driveCopyFolder(template: string, values: TemplateValues): string {
  const usable = template.trim().replace(/\\/g, '/').startsWith('..') ? DEFAULT_COPY_TO.template : template;
  return [DRIVE_COPY_FOLDER, ...expandTemplate(usable, values, { allowUp: false }).segments].join('/');
}
