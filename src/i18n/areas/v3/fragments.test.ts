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
import { finishTools } from './finishTools';
import { finishToolsDrafts } from './finishToolsDrafts';
import { zoomSaveDrafts } from './zoomSaveDrafts';
import { v3TextFor } from './index';

test('V3 word fragments never share a key (a later fragment would silently replace an earlier one)', () => {
  const fragments: Record<string, Record<string, string>> = { places, choose, edit, share, adjust, tools, account, bursts, shareVideo, packs, found, canvas, round2, shareFinish, saving, editRoute, relink, learning, styles, cloudJobs, hybrid, styleLearn, cloudAnalyse, zoomSave, finishTools };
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
