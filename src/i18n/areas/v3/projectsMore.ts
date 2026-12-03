import { projectBackup } from "./projectBackup";
/**
 * InFlight V3 Projects home and Add, the V2 parts brought back: sort the list, Recently deleted (30 days, Restore or
 * Delete now), and XMP sidecars (read when added with the photos, saved from the open shoot). British English source;
 * drafts for every full language are in `projectsMoreDrafts.ts`.
 */
export const projectsMore = {
  ...projectBackup,
  removePhotoFromShoot: "Remove from project",
  removedPhotosMoved: "Moved to Removed photos. The original is unchanged.",
  removedPhotosSaveFailed: "Could not save this change. Nothing was removed or restored.",
  removedPhotosTitle: "Removed photos",
  removedPhotosIntro: "Taken out of this project. The original file on disk was never touched, moved or deleted.",
  removedPhotosRestore: "Restore",
  removedPhotosRestoreAll: "Restore all",
  projectsSort: "Sort",
  projectsSortEdited: "Last edited",
  projectsSortName: "Name",
  projectsSortCreated: "Newest",
  projectRemoveToDeleted: "Remove {name} from the list? It stays in Recently deleted for 30 days. Your photos and choices stay.",
  projectsDeletedHeading: "Recently deleted ({count})",
  projectsDeletedLead: "Kept for 30 days, then gone. Your photos and originals are never touched.",
  projectsDeletedCreated: "Created: {date}",
  projectsDeletedDaysLeft: "Days left: {count}",
  projectsDeletedRestore: "Restore",
  projectsDeletedRestoreHint: "Put {name} back on the list",
  projectsDeletedPurge: "Delete now",
  projectsDeletedPurgeConfirm: "Delete {name} for good? This cannot be undone. Your photos and originals are not touched.",
  projectsDeletedPurgeYes: "Delete for good",
  msgProjectRemoved: "{name} moved to Recently deleted.",
  msgProjectRestored: "{name} is back on the list.",
  xmpSave: "Save XMP",
  xmpSaveHint: "Save stars and picks as .xmp files named like your photos, for Lightroom and other apps. Your originals are not changed.",
  msgXmpSaved: "XMP saved: {count}, as {name}. Put them beside your photos.",
  msgXmpNothing: "No stars or picks to save yet.",
  msgXmpSameName: "Not saved: {count}. Another photo has the same name.",
  msgXmpSaveFailed: "The XMP files could not be saved. Try again.",
  msgXmpRead: "XMP files read: {count}. Stars and picks came in where you had not chosen yet.",
  msgXmpRejectsLeft: "Rejected in another app: {count}. Left for you to decide.",
  msgXmpUnused: "XMP files not used: {count}. No single photo has that name.",
};
