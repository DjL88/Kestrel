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

test('V3 word fragments never share a key (a later fragment would silently replace an earlier one)', () => {
  const fragments: Record<string, Record<string, string>> = { places, choose, edit, share, adjust, tools, account, bursts, shareVideo, packs, found, canvas, round2, shareFinish, saving, editRoute, relink, learning, styles, cloudJobs, hybrid, styleLearn, cloudAnalyse };
  const owner = new Map<string, string>();
  for (const [name, words] of Object.entries(fragments)) {
    for (const key of Object.keys(words)) {
      assert.equal(owner.get(key), undefined, `"${key}" is in both ${owner.get(key)} and ${name}`);
      owner.set(key, name);
    }
  }
});
