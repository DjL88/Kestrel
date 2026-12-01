/**
 * InFlight V3 Settings › Saving speed: the Faster saves switch (off by default). With it on, a browser develops up to
 * three photos at once when several are saved (src/core/v3LaneBudget.ts developPoolSize); each costs about 3.5 GB more
 * memory, measured. British English source; drafts for every full language are in `speedDrafts.ts`.
 */
export const speed = {
  speedHeading: "Saving speed",
  fasterSaves: "Faster saves (uses more memory)",
  fasterSavesHint: "When you save several photos, develops two or three at once, about twice as fast. Each one beside the first uses about 3.5 GB more memory, so turn this on only if this computer has 16 GB or more. Off, one photo is developed at a time.",
  fasterSavesDesktopHint: "The desktop app already checks its free memory and develops more photos at once when there is room. This switch changes nothing here.",
};
