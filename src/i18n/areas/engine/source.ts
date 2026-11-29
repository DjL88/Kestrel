/**
 * Words the V2 engine connection says about a photo: Co-pilot and Auto-pilot results, the deep vision review, denoise
 * results, and the Info panel's fallbacks. British English source. Owner decision 10: whatever a model or assistant
 * produces reaches the screen in the person's language, in plain words, and "unknown" stays unknown in every language.
 */
export const source = {
  /** Slider names in Co-pilot's steps, so each step points at a slider the person can find in Adjust. */
  steps: {
    whiteBalance: 'White balance', temperature: 'Temperature', tint: 'Tint', exposure: 'Exposure', contrast: 'Contrast',
    highlights: 'Highlights', shadows: 'Shadows', whites: 'Whites', blacks: 'Blacks', toneCurve: 'Tone curve',
    vibrance: 'Vibrance', saturation: 'Saturation', colourMixer: 'Colour mixer', clarity: 'Clarity', detailRecovery: 'Texture',
    sharpen: 'Sharpen', denoiseLuminance: 'Luminance noise', denoiseColour: 'Colour noise', upscaleFactor: 'Upscale',
    masks: 'Local adjustments',
  },
  notMeasured: 'Not measured',
  notRecorded: 'Not recorded',
  /** A subject name the app suggested itself, not one the person chose. */
  /** What kind of subject a photo shows, when no species is named. */
  subjectKinds: { wildlife: 'Wildlife', people: 'People', landscape: 'Landscape', other: 'Other subject' },

  /** Auto-pilot and Co-pilot results. */
  auto: {
    ready: 'Checked edit suggestions are ready to preview.',
    noneDifferent: 'No visibly different edit passed the checks.',
    appliedGentler: 'Auto applied a gentler version: the full one failed a safety check.',
    applied: 'Auto applied. Drag the strength to taste, or undo it.',
    looksGood: 'Looks good: the measured values are in range, so nothing was changed.',
    cannotImprove: 'Cannot improve this safely, so nothing was changed.',
    withheld: 'A suggested edit was held back because it failed a check.',
    alreadyEnhanced: 'Already enhanced: Auto\'s last result is still on this photo, and running it again would change nothing. Undo it, or move a slider and run Auto again.',
    measured: (s: number, lo: number, hi: number, b: number, l: number) => `Subject lightness ${s}% (target ${lo} to ${hi}%). Brightest detail ${b}% (limit ${l}%). No change passed every safety check.`,
    liftAnywayNote: 'Lifted anyway, by your choice: the brightest areas may lose detail. Undo takes it back.',
    guard: {
      held: 'Lifting this photo would blow out its highlights, so it was left as it is.',
      liftDropped: 'Lifting this photo would blow out its highlights, so the lift was left out and the other changes were kept.',
      recovered: 'The highlights were pulled back a little so the lift does not blow them out.',
      zoned: 'The lift is aimed at the dark areas rather than the whole frame, so the bright areas keep their detail.',
      liftedLess: 'The lift was kept smaller than it could have been, so the bright areas do not blow out.',
    },
    reasons: {
      clipWhite: 'Brightening would blow bright areas, such as water specks, out to pure white.',
      crushedBlack: 'The edit would crush dark areas to pure black.',
      vividColours: 'The edit would change vivid colours, such as plumage, too far.',
      lostDetail: 'The edit would lose fine detail, or highlight and shadow detail.',
      halos: 'The edit would add halos around sharp edges.',
      subjectSmall: 'The subject is small in the frame, so the check could not be sure.',
      crunchyBackground: 'The edit would make the out-of-focus background look crunchier.',
      noisyShadows: 'The edit would brighten noisy shadows into grey.',
      flatBackground: 'The edit would flatten the bright background.',
      noSafeLift: 'No safe lift was found: lifting it would clip highlights or show noise.',
      strongColour: 'Colour is strong or clipped, and softening it was not safe.',
      incomplete: 'The check could not be completed, so nothing was changed.',
      noneChecked: 'No edit passed every check, so nothing was changed.',
      keptDark: 'This photo is tagged as dark on purpose (Low key, night or similar), so it was left as it is. Remove the tag to let Auto brighten the subject.',
    },
    multipleSubjects: 'Each subject was checked on its own for lost highlights and shadows. Species colour correction was held back.',
    coverageUnavailable: 'Not every subject could be outlined, so only whole-photo suggestions were considered.',
    speciesReference: (features: string) => `Species reference (a guide, not a measured colour): ${features}`,
  },

  /** The deep vision review notice. */
  deepReview: {
    none: 'Deep review: no subject the detector trusts was found in this photo.',
    confidence: { high: 'high', medium: 'medium', low: 'low' },
    sharpness: { subjectSharp: 'sharp', subjectOk: 'reasonably sharp', subjectSoft: 'soft', noSubject: 'unclear', unavailable: 'unclear' },
    trusted: (confidence: string, sharpness: string) => `Deep review: found a ${confidence}-confidence, ${sharpness} subject.`,
    untrusted: (sharpness: string) => `Deep review: found a subject too ${sharpness} to trust.`,
    witness: { bird: 'bird', aircraft: 'aircraft', person: 'person', animal: 'animal', vehicle: 'vehicle' },
    agreed: (subject: string) => `The scene reading confirmed it as a ${subject}.`,
    conflict: (reading: string, detector: string) => `The scene reading disagrees: it says ${reading}, the detector says ${detector}. Treat this as unresolved.`,
    suggested: (name: string, description: string) => `Suggested: "${name}" - ${description}`,
  },

  /** Denoise results, shown after "Denoise this photo". */
  denoise: {
    noVisibleNoise: 'No visible noise was found at full size, so nothing was changed.',
    protectionLost: 'The subject could not be protected safely this time. Your existing edits were kept.',
    cloud: 'Denoised in the InFlight cloud from a working-size copy, and checked on this device.',
    cloudNotUsed: 'The cloud was not used for this one, so it ran on this device.',
    cloudWhy: { offline: 'The cloud was not used: you are offline.', 'signed-out': 'The cloud was not used: you are not signed in.', 'no-consent': 'The cloud was not used: you have not said yes to it.', failed: 'The cloud did not answer, so it ran on this device.', unverified: 'The cloud\'s result could not be confirmed, so it ran on this device.' },
    device: 'Denoised on this device.',
    layersFull: 'Each subject could not have its own layer, so one combined protection layer was used.',
    protected: (count: number) => (count === 1
      ? 'Denoised on this device, with the subject protected.'
      : `Denoised on this device, with ${count} subjects protected together.`),
    global: 'No subject outline was reliable, so denoise was applied evenly to the whole photo.',
    failedCheck: 'The result did not pass the quality check. Your existing edits were kept.',
    mainThread: 'This device could not denoise in the background, so InFlight may have paused while it worked.',
    workerUnavailable: 'This device could not denoise in the background, so nothing was changed (running it here would freeze InFlight). Try again after restarting InFlight.',
    learnedNoWorker: "The learned denoise could not run in the background on this device, so only the built-in denoise was compared.",
    learnedLostDetail: "At full size the learned denoise smoothed away real detail on the subject, so the built-in denoise was used instead.",
    leftAsItWas: (notes: string) => `Left as it was. ${notes}`,
    /** One plain line on what was measured: noise on a 0 to 255 scale (m), where it starts to show (n), and the ISO when known. */
    measured: (m: string, n: string, iso: string | null) => `Measured noise ${m}${iso ? ` at ISO ${iso}` : ''}. It starts to show from ${n}.`,
    /** "Denoise anyway" on a photo whose noise read as not visible: said gently, with what was measured. */
    anyway: (m: string, s: string, iso: string | null) => `Denoised anyway at a gentle strength (${s}). Measured noise ${m}${iso ? ` at ISO ${iso}` : ''}, below where it starts to show.`,
    /** A RAW whose sensor data has not been developed yet: noise cannot be measured on the camera's small preview. */
    notDeveloped: (f: string) => `${f} has not been developed from its RAW sensor data yet, so its noise cannot be measured. Develop it at full size first, or wait for a develop that is already running, then run Denoise again. Nothing was changed.`,
    /** The reading may include the subject, because it filled too much of the frame to leave out. */
    wholeFrameLarge: 'The subject filled too much of the frame to leave out, so the whole picture was read.',
    /** The reading includes the subject, because none was found. */
    wholeFrameNoSubject: 'No subject was found, so the whole picture was read, subject included.',
    /** The Tasks row detail once noise has been measured. */
    measuredStage: (m: string, s: string) => `Noise measured ${m}, strength ${s}`,
  },
  /** Notices and task names from the V2 workspace's main jobs: open, import, cull, export, masks, denoise, checks. */
  workspace: {
    templateNotSaved: 'InFlight could not save the template on this device.',
    projectNotSaved: 'InFlight could not save this project. Your original photos are unchanged.',
    projectSaveRetrying: 'InFlight could not save this project. It keeps trying; leave InFlight open until it says saved. Your original photos are unchanged.',
    projectSavedAfterRetry: 'Saved. Nothing was lost.',
    projectNotOpened: 'That project could not be opened.',
    /** Desktop Reconnect: find moved or unplugged originals in a folder or drive, proved by their contents. */
    relink: {
      chooseFolder: 'Choose the folder or drive that holds the original photos',
      nothingMissing: 'Every original in this project is connected. Nothing was changed.',
      checking: (count: number) => (count === 1
        ? 'Checking 1 original against the files in that folder…'
        : `Checking ${count} originals against the files in that folder…`),
      reconnected: (count: number) => (count === 1
        ? 'Reconnected 1 photo. Its contents match the original exactly.'
        : `Reconnected ${count} photos. Their contents match the originals exactly.`),
      stillMissing: (count: number) => (count === 1 ? '1 more still needs reconnecting.' : `${count} more still need reconnecting.`),
      noMatch: 'No file in that folder matches a missing original, so nothing was linked. A file that only shares the name is never used.',
      ambiguous: (count: number) => (count === 1
        ? '1 photo has more than one identical file in that folder, so it was left for you to choose a narrower folder.'
        : `${count} photos have more than one identical file in that folder, so they were left for you to choose a narrower folder.`),
      unverifiable: (count: number) => (count === 1
        ? '1 older photo has no recorded fingerprint, so it cannot be reconnected safely. Import it again as a new photo.'
        : `${count} older photos have no recorded fingerprint, so they cannot be reconnected safely. Import them again as new photos.`),
      scanLimit: 'That folder is too large to search completely. Choose a folder closer to the photos.',
      unreadable: 'InFlight could not read that folder. Nothing was changed.',
    },
    thumbnailsTask: (count: number) => (count === 1 ? 'Preparing 1 thumbnail' : `Preparing ${count} thumbnails`),
    thumbnailsGroup: 'Preparing thumbnails',
    checksGroup: 'Checking photos and their colour',
    thumbnailStage: 'Reading and scaling this photo',
    thumbnailFailed: (filename: string) => `Could not make the thumbnail for ${filename}. Reconnect the original and try again.`,
    rawJpegXl: 'This RAW uses JPEG XL compression, which InFlight can’t read yet. The original is untouched.',
    notConnected: (names: string) => `Not connected to the InFlight engine yet, so not applied: ${names}.`,
    exportRunning: 'An export is already running.',
    selectOneRaw: 'Select one RAW photo to export its TIFF.',
    selectOneRawPng: 'Select one RAW photo to export its PNG.',
    rawTiffTask: 'Preparing 16-bit RAW TIFF',
    rawPngTask: 'Preparing 16-bit RAW PNG',
    rawTiffDevelop: 'Developing the RAW sensor data to 16-bit',
    rawTiffSave: 'Saving the TIFF master',
    rawPngSave: 'Saving the PNG master',
    saveCancelled: 'Save cancelled.',
    rawTiffSaved: 'Saved the 16-bit RAW TIFF. Your original is unchanged.',
    rawPngSaved: 'Saved the 16-bit RAW PNG. Your original is unchanged.',
    rawTiffFailed: 'RAW TIFF export failed. Open Tasks to see why.',
    rawPngFailed: 'RAW PNG export failed. Open Tasks to see why.',
    rawTiffCancelled: 'RAW TIFF export cancelled.',
    rawPngCancelled: 'RAW PNG export cancelled.',
    rawTiffNotQueued: 'Could not start a 16-bit RAW TIFF.',
    rawPngNotQueued: 'Could not start a 16-bit RAW PNG.',
    noFolder: 'No folder was selected. Nothing was exported.',
    exportQueued: (count: number) => (count === 1
      ? 'Queued 1 export. You can keep editing; open Tasks to pause, prioritise or cancel.'
      : `Queued ${count} exports. You can keep editing; open Tasks to pause, prioritise or cancel.`),
    exportDone: (count: number) => (count === 1
      ? 'Exported 1 file. Your originals are unchanged.'
      : `Exported ${count} files. Your originals are unchanged.`),
    exportSomeFailed: 'Some exports failed. Open Tasks and choose Retry failed. Files already saved stay in place.',
    exportStopped: 'Export stopped. Files already saved stay in place.',
    enlargementTask: 'Making the enlargement preview',
    exportNotQueued: 'Could not start this export.',
    pickerTimingTitle: 'Folder picker timing (this device only)',
    waitBusy: 'Waiting: the computer is busy, so this starts when the task before it finishes.',
    waitMemory: 'Waiting: memory is low, so this starts when the task before it finishes.',
    pickerTiming: (app: number, picker: number) => `InFlight asked for the folder picker ${app} s after Save files; the picker answered ${picker} s later (including the time spent choosing).`,
    exportFolderUnwritable: (folder: string, reason: string) => `InFlight could not make the export folder in ${folder}${reason ? ` (${reason})` : ''}. Choose another folder, or check that the drive is connected and not read-only. Nothing was exported.`,
    destinationUnavailable: 'That export destination is unavailable. Choose a local ZIP, separate files or a desktop folder.',
    cullPro: 'Auto pick is part of InFlight Pro.',
    cullOffer: "Photos added. Press Auto pick to sort them on this device; nothing is flagged until you do.",
    cullSwitchedOff: "Auto pick is switched off for this account, so it did not run. Your photos are unchanged.",
    cullRunning: 'Auto pick is already running.',
    cullNothing: 'Every photo already has a decision, so there is nothing to cull.',
    cullTask: 'Auto pick and analyse',
    cullScan: 'Scanning the photos and comparing across the shoot',
    cullNoDetector: 'The subject detector is unavailable. Auto pick used sharpness and exposure only, so it is less certain.',
    cullDetectorStage: 'Subject detection unavailable; please review',
    cullApply: 'Applying suggestions without changing your own flags',
    cullFailed: 'Auto pick failed. No new decisions were applied. Open Tasks for details.',
    cullNotQueued: 'Auto pick could not start.',
    formatFirst: 'Choose an existing photo format before splitting it.',
    formatRejoined: 'Format rejoined into one frame.',
    formatSplit: (count: number) => `This format will export as ${count} frames in a row.`,
    skyUnavailable: 'Sky detection is unavailable. Add a manual Gradient instead.',
    brushUnavailable: 'Brush painting is not connected to the canvas yet. Use an adjustable Oval or Gradient.',
    masksFull: 'This photo has the most masks it can hold. Remove one first.',
    tapNothingSelected: 'Nothing was selected at that point. Tap inside the subject.',
    tapNotAnswered: 'That tap could not be answered. Nothing was changed.',
    ovalAdded: 'Added an adjustable Oval area mask. Open its layer to place it, then move a slider to change the photo. You can undo this.',
    gradientAdded: 'Added an adjustable Gradient mask. Open its layer to place it, then move a slider to change the photo. You can undo this.',
    findSubjectTask: 'Finding the subject',
    findBackgroundTask: 'Finding the background',
    findEdgesStage: 'Finding the subject’s edges on this device',
    maskDiscarded: 'The mask was not kept because the photo changed or its layers are full. Try finding the subject again.',
    saveMaskStage: 'Saving a mask you can undo',
    subjectMaskAdded: (confidence: string) => (confidence
      ? `Added the subject mask (${confidence} confidence). It changes nothing until you move one of its sliders.`
      : 'Added the subject mask. It changes nothing until you move one of its sliders.'),
    backgroundMaskAdded: (confidence: string) => (confidence
      ? `Added the background mask (${confidence} confidence). It changes nothing until you move one of its sliders.`
      : 'Added the background mask. It changes nothing until you move one of its sliders.'),
    confidence: { high: 'high', medium: 'medium', low: 'low' },
    subjectFailed: 'Subject detection failed. Open Tasks for details.',
    subjectApproximate: 'Approximate subject area, from the detector. It is a soft area inside the detector\'s box, not an outline: refine it with the brush.',
    subjectNoneFound: 'The detector found no subject. Draw a region yourself with the brush or a shape mask.',
    subjectNotQueued: 'Could not start subject detection.',
    denoiseTask: (filename: string) => `Denoising ${filename}`,
    denoiseStage: 'Denoising and checking detail',
    denoiseNoSource: 'Denoise could not read the original photo.',
    denoisePhotoChanged: 'The photo changed, so no denoise result was applied. Run denoise again.',
    denoiseApplyStage: 'Applying checked adjustments you can undo',
    denoiseFailed: 'Denoise did not finish. Open Tasks to see why.',
    denoiseNotQueued: 'Denoise could not start.',
    suggestionStale: 'The photo changed after this suggestion was made. Wait for a fresh check.',
    checkTask: (filename: string) => `Checking ${filename} and its colour`,
    originalTooSmall: (name: string, w: number, h: number, ew: number, eh: number) => `${name} would have been ${w} × ${h} px, smaller than its Original ${ew} × ${eh} px, so it was not exported. The full-resolution develop was not available; nothing smaller was saved. Try again once Tasks is quiet.`,
    originalCropped: (name: string, w: number, h: number) => `${name}: Original exported at ${w} × ${h} px, the part of the photo its Original crop shows.`,
    checkStage: 'Looking at exposure, colour and scene',
    secondOpinionStage: "Second opinion from the on-device vision model",
    checkFailed: 'Could not check this photo. Open Tasks for details.',
    deepTask: 'Running a deep vision review',
    deepStage: 'Looking at the subjects and photo quality',
    deepNoResult: 'The deep vision review gave no usable result.',
    deepFailed: 'Deep vision review failed. Open Tasks for details.',
    deepNotQueued: 'Could not start the deep vision review.',
    importRunning: 'Photos are already being added. Wait for them to finish, or stop that task first.',
    importNothingNew: 'Those photos are already in this project.',
    importTask: (count: number) => (count === 1 ? 'Adding 1 photo' : `Adding ${count} photos`),
    folderLooking: (folder: string) => `Looking through ${folder} for photos…`,
    folderLookingProgress: (folder: string, done: number, total: number) => `Looking through ${folder}: ${done} of ${total} photos`,
    importReadStage: 'Reading the original and recording its fingerprint',
    importOneFailed: (filename: string) => `Could not import ${filename}. Check the original and try again.`,
    importUnreadable: (names: string) => `Could not read ${names}.`,
    importSaveStage: 'Saving the photo in this project',
    importSomeFailed: (added: number) => `Some photos could not be imported. ${added} were added. Open Tasks to retry only the ones that failed.`,
    importStopped: (added: number) => `Import stopped. ${added} photos were added. Your originals are unchanged.`,
    importNotFinished: (count: number, names: string) => `The last import into this project did not finish: ${count} photos were not added (${names}). Import them again to add them. Photos already added are kept.`,
    importFailed: 'Adding photos failed. Your originals were not changed.',
  },
};
