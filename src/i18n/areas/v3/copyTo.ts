/**
 * Settings › Copy to and its job in Jobs: copy originals from a camera card or a tethered camera into a folder, checked,
 * and work from the copy (owner, 1 Dec 2026). British English source; drafts for every full language in `copyToDrafts.ts`.
 */

export const copyTo = {
  copyHeading: "Copy to",
  copyPreviewName: "Copy originals (preview)",
  copyPreviewHint: "Copies photos from a camera card or a tethered camera into a folder you choose. InFlight checks each copy and works from it, so nothing is lost when the card or camera is unplugged. Originals are never moved, renamed or deleted.",
  copyWhenLegend: "Which photos to copy",
  copyAuto: "From camera cards and tethered cameras (recommended)",
  copyAlways: "Every photo added",
  copyLeave: "None: leave originals where they are",
  copyFolder: "Copy folder",
  copyFolderNone: "Not chosen yet",
  copyChooseFolder: "Choose folder…",
  copyTemplate: "Folders inside it",
  copyTemplateHint: "Use {projectName}, {date}, {yyyy}, {mm}, {dd}, {camera} or {cardLabel}. Start with ../ to copy next to the photos' own folder.",
  copyExample: "For example: {path}",
  copyBackup: "Backup folder (optional)",
  copyBackupRemove: "No backup",
  copyDrivesLater: "Google Drive, Dropbox and OneDrive as copy folders come with Drives; for now, a folder on this computer or a NAS.",
  copyJob: "Copying originals",
  copyJobStatus: "{done} of {total} · {name}",
  copyReceiptTitle: "Originals copied",
  copyReceiptSummary: "Copied: {copied}. Already there: {same}. Could not copy: {failed}.",
  copyReceiptWhere: "Copies are in {folder}",
  copySafeToFormat: "Every photo from the card has a checked copy in every folder: the card is safe to format.",
  copyNotSafe: "Keep the card: not every photo has a checked copy yet.",
  copyFailedReason: "Added from where it is: {reason}",
  copyNeedsFolder: "Copy to is on but has no copy folder yet, so these photos were added from where they are. Choose one in Settings.",
};
