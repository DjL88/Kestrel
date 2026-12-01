/**
 * The analyse models ship inside the processing image by default (owner, 1 Dec 2026: models in the package, not an
 * extra download), and a build that cannot bake a required model fails instead of shipping without it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyseCatalogue, BAKED_TASKS_REQUIRED, missingRequired, requiredTasks } from '../src/analyseModels';

const catalogue = analyseCatalogue('https://mirror.example/bundled');
const idOf = (task: string) => catalogue.find((m) => m.task === task)!.id;

test('the Dockerfile bakes the models by default and requires the three a pinned source can give today', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  assert.match(dockerfile, /^ARG INFLIGHT_BAKE_MODELS=1$/m);
  assert.match(dockerfile, /^ARG INFLIGHT_BAKE_REQUIRE="labels boxes outline"$/m);
  assert.deepEqual([...BAKED_TASKS_REQUIRED], ['labels', 'boxes', 'outline']);
  // Every required task is one the catalogue knows.
  for (const task of BAKED_TASKS_REQUIRED) assert.ok(catalogue.some((m) => m.task === task), task);
});

test('INFLIGHT_BAKE_REQUIRE: blank gives the default, "none" requires nothing, otherwise the listed tasks', () => {
  assert.deepEqual(requiredTasks(undefined), [...BAKED_TASKS_REQUIRED]);
  assert.deepEqual(requiredTasks('  '), [...BAKED_TASKS_REQUIRED]);
  assert.deepEqual(requiredTasks('none'), []);
  assert.deepEqual(requiredTasks('labels, species'), ['labels', 'species']);
});

test('a missing, failed or unknown required model is reported; species is not required until it is in the bucket', () => {
  const allButSpecies = { [idOf('labels')]: true, [idOf('boxes')]: true, [idOf('outline')]: true, [idOf('species')]: false };
  assert.deepEqual(missingRequired(allButSpecies, catalogue, BAKED_TASKS_REQUIRED), []);
  assert.deepEqual(missingRequired({ ...allButSpecies, [idOf('outline')]: false }, catalogue, BAKED_TASKS_REQUIRED), ['outline']);
  assert.deepEqual(missingRequired({}, catalogue, ['labels', 'boxes']), ['labels', 'boxes']);
  assert.deepEqual(missingRequired(allButSpecies, catalogue, ['species']), ['species']);
  assert.deepEqual(missingRequired(allButSpecies, catalogue, ['lables']), ['lables']);
});
