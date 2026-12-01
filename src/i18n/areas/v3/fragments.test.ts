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
import { cloudAnalyse } from './cloudAnalyse';
import { hybrid } from './hybrid';
import { learning } from './learning';
import { styleLearn } from './styleLearn';
import { zoomSave } from './zoomSave';
import { zoomSaveDrafts } from './zoomSaveDrafts';
import { zoomEye } from './zoomEye';
import { zoomEyeDrafts } from './zoomEyeDrafts';
import { v3TextFor } from './index';

test('V3 word fragments never share a key (a later fragment would silently replace an earlier one)', () => {
  const fragments: Record<string, Record<string, string>> = { places, choose, edit, share, adjust, tools, account, bursts, shareVideo, packs, found, canvas, round2, shareFinish, saving, editRoute, relink, learning, styles, cloudJobs, hybrid, styleLearn, cloudAnalyse, zoomSave, zoomEye };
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

test('Zoom to eye words: three labels (eye, subject, centre), every language drafts every key with {percent}', () => {
  for (const [code, words] of Object.entries(zoomEyeDrafts)) {
    for (const [key, source] of Object.entries(zoomEye)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
  for (const source of Object.values(zoomEye)) assert.equal(holes(source), 'percent', 'said from the true zoom, never a fixed 100%');
  assert.match(zoomEye.msgEyeLikely, /^Eye: /);
  assert.match(zoomEye.msgEyeNoneSubject, /^No eye found: .*subject\.$/);
  assert.match(zoomEye.msgEyeNoneCentre, /^No eye or subject found: .*centre\.$/);
  for (const source of Object.values(zoomEye)) assert.doesNotMatch(source, /middle|focus point|sharp/i);
  assert.equal((v3TextFor('de') as unknown as Record<string, string>).msgEyeNoneCentre, zoomEyeDrafts.de.msgEyeNoneCentre);
});
