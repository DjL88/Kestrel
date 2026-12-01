import { test } from 'node:test';
import assert from 'node:assert/strict';
import { places } from './places';
import { choose } from './choose';
import { edit } from './edit';
import { share } from './share';
import { adjust } from './adjust';
import { tools } from './tools';
import { account } from './account';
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
import { cloudAnalyse } from './cloudAnalyse';
import { ownAi } from './ownAi';
import { hybrid } from './hybrid';
import { prewarm } from './prewarm';
import { autoCorrect } from './autoCorrect';
import { autoCorrectDrafts } from './autoCorrectDrafts';
import { learning } from './learning';
import { styleLearn } from './styleLearn';
import { zoomSave } from './zoomSave';
import { projectAdd } from './projectAdd';
import { zoomSaveDrafts } from './zoomSaveDrafts';
import { subjects } from './subjects';
import { subjectsDrafts } from './subjectsDrafts';
import { shareKeep } from './shareKeep';
import { shareKeepDrafts } from './shareKeepDrafts';
import { v3TextFor } from './index';

test('V3 word fragments never share a key (a later fragment would silently replace an earlier one)', () => {
  const fragments: Record<string, Record<string, string>> = { places, choose, edit, share, adjust, tools, account, bursts, shareVideo, packs, found, canvas, round2, shareFinish, saving, editRoute, relink, learning, styles, cloudJobs, hybrid, styleLearn, cloudAnalyse, zoomSave, subjects, prewarm, autoCorrect, ownAi, projectAdd, cloudSources, shareKeep };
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
