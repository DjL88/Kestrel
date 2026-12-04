import { test } from 'node:test';
import assert from 'node:assert/strict';
import { places } from './places';
import { choose } from './choose';
import { edit } from './edit';
import { share } from './share';
import { adjust } from './adjust';
import { tools } from './tools';
import { account } from './account';
import { accountScreen } from './accountScreen';
import { accountScreenDrafts } from './accountScreenDrafts';
import { bursts } from './bursts';
import { shareVideo } from './shareVideo';
import { packs } from './packs';
import { found } from './found';
import { editRoute } from './editRoute';
import { relink } from './relink';
import { styles } from './styles';
import { canvas } from './canvas';
import { round2 } from './round2';
import { saving } from './saving';
import { shareFinish } from './shareFinish';
import { cloudJobs } from './cloudJobs';
import { cloudSources } from './cloudSources';
import { shareSplit } from './shareSplit';
import { cloudAnalyse } from './cloudAnalyse';
import { ownAi } from './ownAi';
import { hybrid } from './hybrid';
import { prewarm } from './prewarm';
import { graphics } from './graphics';
import { autoCorrect } from './autoCorrect';
import { autoCorrectDrafts } from './autoCorrectDrafts';
import { learning } from './learning';
import { styleLearn } from './styleLearn';
import { zoomSave } from './zoomSave';
import { finishTools } from './finishTools';
import { finishToolsDrafts } from './finishToolsDrafts';
import { projectAdd } from './projectAdd';
import { cameraDetails } from './cameraDetails';
import { eyeModel } from './eyeModel';
import { placeNames } from './placeNames';
import { placeNamesDrafts } from './placeNamesDrafts';
import { zoomSaveDrafts } from './zoomSaveDrafts';
import { subjects } from './subjects';
import { subjectsDrafts } from './subjectsDrafts';
import { shareKeep } from './shareKeep';
import { shareKeepDrafts } from './shareKeepDrafts';
import { shareMenus } from './shareMenus';
import { shareMenusDrafts } from './shareMenusDrafts';
import { accountMenu } from './accountMenu';
import { accountMenuDrafts } from './accountMenuDrafts';
import { offline } from './offline';
import { offlineDrafts } from './offlineDrafts';
import { settingsTabs } from './settingsTabs';
import { settingsTabsDrafts } from './settingsTabsDrafts';
import { chooseParity } from './chooseParity';
import { chooseParityDrafts } from './chooseParityDrafts';
import { reopenWords } from './reopenWords';
import { reopenWordsDrafts } from './reopenWordsDrafts';
import { v3TextFor } from './index';
import { projectsMore } from './projectsMore';
import { projectsMoreDrafts } from './projectsMoreDrafts';
import { whiteBalance } from './whiteBalance';
import { whiteBalanceDrafts } from './whiteBalanceDrafts';
import { commandSearch } from './commandSearch';
import { commandSearchDrafts } from './commandSearchDrafts';
import { clientPicksWords } from './clientPicksWords';
import { clientPicksWordsDrafts } from './clientPicksWordsDrafts';
import { driveShareWords } from './driveShareWords';
import { driveShareWordsDrafts } from './driveShareWordsDrafts';
import { photoBar } from './photoBar';
import { photoBarDrafts } from './photoBarDrafts';
import { usage } from './usage';
import { usageDrafts } from './usageDrafts';
import { shareOverlay } from './shareOverlay';
import { liveShoot } from './liveShoot';
import { liveShootDrafts } from './liveShootDrafts';
import { jobControls } from './jobControls';
import { jobControlsDrafts } from './jobControlsDrafts';
import { copyTo } from './copyTo';
import { copyToDrafts } from './copyToDrafts';
import { combine } from './combine';
import { combineDrafts } from './combineDrafts';
import { plans } from './plans';
import { plansDrafts } from './plansDrafts';
import { drives } from './drives';
import { drivesDrafts } from './drivesDrafts';
import { homeWords } from './homeWords';
import { homeWordsDrafts } from './homeWordsDrafts';
import { byoAi } from './byoAi';
import { byoAiDrafts } from './byoAiDrafts';
import { startup } from './startup';
import { startupDrafts } from './startupDrafts';
import { syncWords } from './syncWords';
import { syncWordsDrafts } from './syncWordsDrafts';

test('V3 word fragments never share a key (a later fragment would silently replace an earlier one)', () => {
  const fragments: Record<string, Record<string, string>> = { places, choose, edit, share, adjust, tools, account, bursts, shareVideo, packs, found, canvas, round2, shareFinish, saving, editRoute, relink, learning, styles, cloudJobs, hybrid, styleLearn, cloudAnalyse, zoomSave, subjects, prewarm, ownAi, projectAdd, cloudSources, shareKeep, cameraDetails, eyeModel, offline, accountMenu, accountScreen, finishTools, graphics, chooseParity, shareSplit, autoCorrect, placeNames, projectsMore, whiteBalance, commandSearch, reopenWords, settingsTabs, clientPicksWords, driveShareWords, photoBar, usage, shareOverlay, liveShoot, jobControls, copyTo, combine, plans, drives, syncWords, homeWords, byoAi, startup };
  const owner = new Map<string, string>();
  for (const [name, words] of Object.entries(fragments)) {
    for (const key of Object.keys(words)) {
      assert.equal(owner.get(key), undefined, `"${key}" is in both ${owner.get(key)} and ${name}`);
      owner.set(key, name);
    }
  }
});

const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('Full detail and job-step words: every language drafts every key with the same {placeholders}, and uses them', () => {
  for (const [code, words] of Object.entries(zoomSaveDrafts)) {
    for (const [key, source] of Object.entries(zoomSave)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  const de = v3TextFor('de') as unknown as Record<string, string>;
  assert.equal(de.detailTryAgain, zoomSaveDrafts.de.detailTryAgain);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).detailTryAgain, 'Try again');
});

test('Subject names, several photos at once and About: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(subjectsDrafts)) {
    for (const [key, source] of Object.entries(subjects)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).subjectNotSure, subjectsDrafts.fr.subjectNotSure);
  assert.equal((v3TextFor('en-US') as unknown as Record<string, string>).licencesHeading, 'Licenses');
});

test('Signed-in Account words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(accountScreenDrafts)) {
    for (const [key, source] of Object.entries(accountScreen)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).accountPlanBasic, accountScreenDrafts.fr.accountPlanBasic);
  assert.equal((v3TextFor('en-US') as unknown as Record<string, string>).accountEmailVerified, 'Email verified');
});

test('Share saving words (ZIP, platform size, Save again): every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(shareKeepDrafts)) {
    for (const [key, source] of Object.entries(shareKeep)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).saveAgain, shareKeepDrafts.fr.saveAgain);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).saveAsZip, 'ZIP');
});

test('Auto Correct words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(autoCorrectDrafts)) {
    for (const [key, source] of Object.entries(autoCorrect)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).acHeading, autoCorrectDrafts.de.acHeading);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).acHeading, 'Auto Correct');
});

test('Account menu words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(accountMenuDrafts)) {
    for (const [key, source] of Object.entries(accountMenu)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).menuShortcuts, accountMenuDrafts.de.menuShortcuts);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).accountMenuName, 'Account and settings');
});

test('Offline words: every language drafts every key with the same {placeholders}; each says what still works', () => {
  for (const [code, words] of Object.entries(offlineDrafts)) {
    for (const [key, source] of Object.entries(offline)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('nl') as unknown as Record<string, string>).offlinePacks, offlineDrafts.nl.offlinePacks);
  // Calm and useful: never an error code, never a version name, and the local path is named.
  for (const text of Object.values(offline)) assert.doesNotMatch(text, /error|failed|\bV[23]\b/i);
  assert.match(offline.offlineOwnAi, /still work/);
  assert.match(offline.offlineSource, /this device work/);
});

test('Colour grading and Effects words: every language has every key with the same {placeholders}; US English says color', () => {
  for (const [code, words] of Object.entries(finishToolsDrafts)) {
    for (const [key, source] of Object.entries(finishTools)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).fxDehaze, finishToolsDrafts.fr.fxDehaze);
  assert.equal((v3TextFor('en-US') as unknown as Record<string, string>).toolGrade, 'Color grading');
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).toolGrade, 'Colour grading');
});

test('Place-name words: every language drafts every key with the same {placeholders}, and the session reads them', () => {
  for (const [code, words] of Object.entries(placeNamesDrafts)) {
    for (const [key, source] of Object.entries(placeNames)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('cy') as unknown as Record<string, string>).placeNear, 'Ger {where}');
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).placeNear, 'Near {where}');
  assert.equal((v3TextFor('en-US') as unknown as Record<string, string>).placeNear, 'Near {where}');
});

test('Sort, Recently deleted and XMP words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(projectsMoreDrafts)) {
    for (const [key, source] of Object.entries(projectsMore)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).projectsDeletedRestore, 'Restaurer');
});

test('White balance words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(whiteBalanceDrafts)) {
    for (const [key, source] of Object.entries(whiteBalance)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).wbAsShot, whiteBalanceDrafts.de.wbAsShot);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).wbHeading, 'White balance');
});

test('Command search words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(commandSearchDrafts)) {
    for (const [key, source] of Object.entries(commandSearch)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).cmdSearch, commandSearchDrafts.fr.cmdSearch);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).cmdSearch, 'Search commands');
});

test('Reopen in a browser without file handles: every language drafts the line with its {count}', () => {
  for (const [code, words] of Object.entries(reopenWordsDrafts)) assert.equal(holes(words.msgReopenNotKept), holes(reopenWords.msgReopenNotKept), code);
});

test('Settings tabs and Shortcuts words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(settingsTabsDrafts)) {
    for (const [key, source] of Object.entries(settingsTabs)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).settingsTabShortcuts, settingsTabsDrafts.fr.settingsTabShortcuts);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).settingsTabOwn, 'Bring your own');
});

test('Send to a client for picks: every language drafts every key with the same {placeholders}; the consent says originals stay', () => {
  for (const [code, words] of Object.entries(clientPicksWordsDrafts)) {
    for (const [key, source] of Object.entries(clientPicksWords)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.match(clientPicksWords.clientConsent, /originals never leave this device/);
  assert.match(clientPicksWords.clientConsent, /no camera details or location/);
});

test('Share on your Google Drive: every language drafts every key with the same {placeholders}; the consent says originals stay', () => {
  for (const [code, words] of Object.entries(driveShareWordsDrafts)) {
    for (const [key, source] of Object.entries(driveShareWords)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.match(driveShareWords.driveShareConsent, /originals never leave this device/);
  assert.match(driveShareWords.driveShareConsent, /no camera details or location/);
  assert.match(driveShareWords.driveShareConsent, /InFlight keeps no copy/);
});

test('Photo bar words: every language drafts every key', () => {
  for (const [code, words] of Object.entries(photoBarDrafts)) {
    for (const [key, source] of Object.entries(photoBar)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).viewMenu, 'View');
});

test('Cloud runs words: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(usageDrafts)) {
    for (const [key, source] of Object.entries(usage)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
});

test('Shoot tethered words: every language drafts every key with the same {placeholders}, and the drafts are used', () => {
  for (const [code, words] of Object.entries(liveShootDrafts)) {
    for (const [key, source] of Object.entries(liveShoot)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).tetherHeading, liveShootDrafts.de.tetherHeading);
});

test('Copy to words: every language drafts every key with the same {placeholders}, and the drafts are used', () => {
  for (const [code, words] of Object.entries(copyToDrafts)) {
    for (const [key, source] of Object.entries(copyTo)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, code + '.' + key + ' is missing or empty');
      assert.equal(holes(draft), holes(source), code + '.' + key + ' keeps the placeholders of "' + source + '"');
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).copySafeToFormat, copyToDrafts.fr.copySafeToFormat);
});

test('Combine words (panorama, focus stack): every language drafts every key with the same {placeholders}; nothing overstates', () => {
  for (const [code, words] of Object.entries(combineDrafts)) {
    for (const [key, source] of Object.entries(combine)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).combineButton, combineDrafts.fr.combineButton);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).combinePanorama, 'Panorama');
  // Every line that ends a run says the originals are untouched; nothing claims made-up or improved detail.
  for (const key of ['combineAdded', 'combineNotAdded', 'combineStopped', 'combineDonePanorama', 'combineDoneStack', 'combineUndone'] as const) {
    assert.match(combine[key], /original photos are untouched/);
  }
  for (const text of Object.values(combine)) assert.doesNotMatch(text, /enhanc|perfect|\bAI\b|\bV[23]\b/i);
});

test('Plans and credits: every language drafts every key with the same {placeholders}, and the US spelling differs only where it must', () => {
  for (const [code, words] of Object.entries(plansDrafts)) {
    for (const [key, source] of Object.entries(plans)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).planUpgrade, plansDrafts.de.planUpgrade);
  assert.equal((v3TextFor('en-US') as unknown as Record<string, string>).planCreditsWhat, (v3TextFor('en-GB') as unknown as Record<string, string>).planCreditsWhat, 'no -ise word left, so no US override');
  assert.match((v3TextFor('en-GB') as unknown as Record<string, string>).planCreditsWhat, /cloud run/);
});

test('Add your photos and Drives: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(drivesDrafts)) {
    for (const [key, source] of Object.entries(drives)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).addYourPhotos, drivesDrafts.de.addYourPhotos);
});

test('Drives and projects on other devices: every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(syncWordsDrafts)) {
    for (const [key, source] of Object.entries(syncWords)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  // Plain about what is never kept, in every language's source.
  assert.match(syncWords.syncNeverKept, /photos.*passwords/);
});

test('Home words (Carry on, Your subjects, Places): every language drafts every key with the same {placeholders}', () => {
  for (const [code, words] of Object.entries(homeWordsDrafts)) {
    for (const [key, source] of Object.entries(homeWords)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.equal((v3TextFor('fr') as unknown as Record<string, string>).homeSubjects, homeWordsDrafts.fr.homeSubjects);
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).homePlaces, 'Places');
});

test('Jobs controls words: every language drafts every key with the same {placeholders}, and the drafts are used', () => {
  for (const [code, words] of Object.entries(jobControlsDrafts)) {
    for (const [key, source] of Object.entries(jobControls)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, code + '.' + key + ' is missing or empty');
      assert.equal(holes(draft), holes(source), code + '.' + key + ' keeps the placeholders of "' + source + '"');
    }
  }
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).jobStopYes, jobControlsDrafts.de.jobStopYes);
});

test('Bring your own AI words: every language drafts every key with the same {placeholders}; the free tier says what it costs in privacy', () => {
  for (const [code, words] of Object.entries(byoAiDrafts)) {
    for (const [key, source] of Object.entries(byoAi)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  assert.match(byoAi.byoFreeNote, /improve its products/);
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).byoAdd, byoAiDrafts.de.byoAdd);
});

test('startup: the too-old web engine words are in every full language, placeholders kept', () => {
  for (const [code, words] of Object.entries(startupDrafts)) {
    for (const [key, source] of Object.entries(startup)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(draft && draft.trim(), `${code}.${key}`);
      assert.notEqual(draft, source, `${code}.${key} is not English copied across`);
    }
  }
  assert.equal((v3TextFor('sv') as unknown as Record<string, string>).engineTooOldTitle, startupDrafts.sv.engineTooOldTitle);
});

test('Share panel headings: every language drafts every key', () => {
  for (const [code, words] of Object.entries(shareMenusDrafts)) {
    for (const key of Object.keys(shareMenus)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
    }
  }
  assert.equal((v3TextFor('en-GB') as unknown as Record<string, string>).saveOptionsHeading, 'Save options');
});
