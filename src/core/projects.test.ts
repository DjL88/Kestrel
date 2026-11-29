import test from 'node:test';
import assert from 'node:assert/strict';
import { appendProjectPhotos, createEmptyProject, filterProjects, importedFrameIds, isStoredForImport, photosShown, projectSearchText, sortProjects, storedFrameId } from './projects';
import { generateDemoShootFrames } from './cullingEngine';
import { planAutoBatch } from './flightModes';
import { createVirtualCopy } from './virtualCopies';

test('adding photos is additive, keeps decisions, and deduplicates originals across imports', () => {
  const [a, b] = generateDemoShootFrames(2);
  const empty = createEmptyProject('shoot', 'Dogs');
  const first = appendProjectPhotos(empty, [{ ...a, decision: 'keep', rating: 5 }], 'first');
  const second = appendProjectPhotos(first, [a, b], 'second');
  assert.equal(second.shoot.title, 'Dogs');
  assert.equal(second.shoot.totalFrames, 2);
  assert.equal(second.selectedFrameId, first.selectedFrameId);
  assert.equal(second.frames[0].decision, 'keep');
  assert.equal(second.frames[0].rating, 5);
  assert.equal(second.frames[1].sequenceIndex, 2);
  assert.notEqual(second.frames[0].id, second.frames[1].id);
});

import { setArchived, splitProjects, unreferencedBlobKeys } from './projects';

function withFiles(id: string, keys: string[], kind: 'file' | 'directory-handle' = 'file') {
  const base = createEmptyProject(id, id);
  return { ...base, frames: keys.map((key, index) => ({ id: `${id}-${index}`, stableKey: key, sourceKind: kind } as import('./types').PhotoFrame)) };
}

test('deleting a project frees only the stored photo copies nothing else uses', () => {
  const doomed = withFiles('a', ['x', 'y', 'z']);
  const other = withFiles('b', ['y']);
  assert.deepEqual(unreferencedBlobKeys(doomed, [other]).sort(), ['x', 'z']);
  assert.deepEqual(unreferencedBlobKeys(doomed, []).sort(), ['x', 'y', 'z']);
});

test('photos read from a folder have no stored copies to free', () => {
  assert.deepEqual(unreferencedBlobKeys(withFiles('a', ['x'], 'directory-handle'), []), []);
});

test('archiving sets a date, restoring clears it, and the lists split cleanly', () => {
  const project = createEmptyProject('p', 'P');
  const archived = setArchived(project, 1000);
  assert.equal(archived.shoot.archivedAt, 1000);
  assert.equal('archivedAt' in setArchived(archived, undefined).shoot, false);
  const { active, archived: gone } = splitProjects([project.shoot, archived.shoot]);
  assert.equal(active.length, 1);
  assert.equal(gone.length, 1);
});

import { TRASH_KEEP_MS, setTrashed, trashExpired } from './projects';

test('deleting moves a project to Recently deleted, keeps everything else, and restoring takes it back out', () => {
  const [photo] = generateDemoShootFrames(1);
  const project = appendProjectPhotos(createEmptyProject('p', 'P'), [{ ...photo, decision: 'keep', rating: 4 }], 'first');
  const deleted = setTrashed(setArchived(project, 500), 1000);
  assert.equal(deleted.shoot.trashedAt, 1000);
  assert.equal(deleted.shoot.archivedAt, 500);
  assert.deepEqual(deleted.frames, project.frames);
  const restored = setTrashed(deleted, undefined);
  assert.equal('trashedAt' in restored.shoot, false);
  assert.equal(restored.shoot.archivedAt, 500);
});

test('a deleted project is in neither the main nor the archived list', () => {
  const live = createEmptyProject('a', 'A');
  const deleted = setTrashed(createEmptyProject('b', 'B'), 1000);
  const deletedArchived = setTrashed(setArchived(createEmptyProject('c', 'C'), 900), 1000);
  const { active, archived } = splitProjects([live.shoot, deleted.shoot, deletedArchived.shoot]);
  assert.deepEqual(active.map((shoot) => shoot.id), ['a']);
  assert.deepEqual(archived, []);
});

import { duplicateProject } from './projects';

test('duplicating gives a separate, complete copy under a new id and name', () => {
  const [a, b] = generateDemoShootFrames(2);
  const source = setArchived(appendProjectPhotos(createEmptyProject('p', 'Dogs'), [{ ...a, decision: 'keep', rating: 5 }, b], 'first'), 700);
  const copy = duplicateProject(source, 'p2', 'Dogs (copy)', 9000);
  assert.equal(copy.shoot.id, 'p2');
  assert.equal(copy.shoot.title, 'Dogs (copy)');
  assert.equal(copy.shoot.createdAt, 9000);
  assert.equal('archivedAt' in copy.shoot, false);
  assert.deepEqual(copy.frames, source.frames);
  assert.equal(copy.selectedFrameId, source.selectedFrameId);
  // Separate: changing the copy leaves the original as it was.
  copy.frames[0].rating = 1;
  assert.equal(source.frames[0].rating, 5);
  // Shared stored copies stay while either project uses them.
  assert.deepEqual(unreferencedBlobKeys(source, [copy]), []);
});

test('a copy of a deleted Quick edits project starts in the main list, as a normal project', () => {
  const source = setTrashed({ ...createEmptyProject('q', 'Q'), shoot: { ...createEmptyProject('q', 'Q').shoot, inbox: true } }, 100);
  const copy = duplicateProject(source, 'q2', 'Q (copy)', 200);
  assert.equal('trashedAt' in copy.shoot, false);
  assert.equal('inbox' in copy.shoot, false);
});

test('a deleted project is removed for good only after the full 30 days', () => {
  assert.equal(TRASH_KEEP_MS, 30 * 24 * 60 * 60 * 1000);
  const shoot = { trashedAt: 1_000 };
  assert.equal(trashExpired(shoot, 1_000 + TRASH_KEEP_MS - 1), false);
  assert.equal(trashExpired(shoot, 1_000 + TRASH_KEEP_MS), true);
  assert.equal(trashExpired({}, Number.MAX_SAFE_INTEGER), false);
});

import { INBOX_ID, createInboxProject, inboxFirst, moveFrames } from './projects';

function framesFor(project: CullingState, keys: string[]) {
  return { ...project, frames: keys.map((key, i) => ({ id: `${project.shoot.id}-${i}`, stableKey: key, filename: `${key}.jpg`, sequenceIndex: i + 1, decision: 'keep', burstGroupId: null, burstIndex: 0, burstCount: 1, exif: {}, isDemo: false, sourceKind: 'file', edit: { exposure: 1, warmth: 0, colour: 0 } } as PhotoFrame)) };
}
import type { CullingState, PhotoFrame } from './types';

test('the Quick edits bucket is flagged, has the helpers off and sorts first', () => {
  const inbox = createInboxProject();
  assert.equal(inbox.shoot.id, INBOX_ID);
  assert.equal(inbox.shoot.inbox, true);
  assert.deepEqual(inbox.settings, { autoCull: false, autoEdit: false });
  const list = inboxFirst([{ id: 'a' }, { id: 'q', inbox: true }, { id: 'b' }] as { id: string; inbox?: boolean }[]);
  assert.deepEqual(list.map((p) => p.id), ['q', 'a', 'b']);
});

test('moving photos takes their edits along and leaves the rest', () => {
  const source = framesFor(createInboxProject(), ['a', 'b', 'c']);
  const target = framesFor(createEmptyProject('t', 'Target'), ['z']);
  const result = moveFrames(source, target, [source.frames[0].id, source.frames[2].id], 'mv1');
  assert.equal(result.moved, 2);
  assert.deepEqual(result.source.frames.map((f) => f.stableKey), ['b']);
  assert.deepEqual(result.target.frames.map((f) => f.stableKey), ['z', 'a', 'c']);
  assert.equal(result.target.frames[1].edit?.exposure, 1, 'edits travel with the photo');
  assert.equal(result.target.frames[1].sequenceIndex, 2);
  assert.equal(result.target.shoot.totalFrames, 3);
  assert.equal(result.source.shoot.totalFrames, 1);
  assert.equal(new Set(result.target.frames.map((f) => f.id)).size, 3, 'ids stay unique');
  assert.deepEqual(result.source.undoStack, []);
});

test('a photo already in the target stays put, and nothing happens if nothing can move', () => {
  const source = framesFor(createInboxProject(), ['a', 'b']);
  const target = framesFor(createEmptyProject('t', 'Target'), ['a']);
  const result = moveFrames(source, target, source.frames.map((f) => f.id), 'mv2');
  assert.equal(result.moved, 1);
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.source.frames.map((f) => f.stableKey), ['a'], 'the duplicate was not removed from the source');
  const none = moveFrames(source, target, [source.frames[0].id], 'mv3');
  assert.equal(none.moved, 0);
  assert.equal(none.source, source);
  assert.equal(none.target, target);
});

test('a photo and its virtual copies always move together, with links kept', () => {
  const base = framesFor(createInboxProject(), ['a', 'b']);
  const copy = { ...base.frames[0], id: 'copy-1', virtualCopy: { originalFrameId: base.frames[0].id, number: 1 }, sequenceIndex: 3 } as PhotoFrame;
  const source = { ...base, frames: [...base.frames, copy] };
  const result = moveFrames(source, createEmptyProject('t', 'T'), ['copy-1'], 'mv4');
  assert.equal(result.moved, 2);
  const movedCopy = result.target.frames.find((f) => f.virtualCopy)!;
  assert.ok(result.target.frames.some((f) => f.id === movedCopy.virtualCopy!.originalFrameId), 'the link points at the moved original');
  assert.deepEqual(result.source.frames.map((f) => f.stableKey), ['b']);
});

test('removed photos are never moved', () => {
  const source = framesFor(createInboxProject(), ['a']);
  const removed = { ...source, frames: [{ ...source.frames[0], removedAt: 5 }] };
  assert.equal(moveFrames(removed, createEmptyProject('t', 'T'), [removed.frames[0].id], 'mv5').moved, 0);
});

test('search finds projects by title and by the photos inside them', () => {
  const projects = [
    { id: 'a', title: 'Spring walk', createdAt: 1, lastUpdatedAt: 5 },
    { id: 'b', title: 'Hide day', createdAt: 2, lastUpdatedAt: 9 },
  ];
  const text = {
    a: projectSearchText([{ filename: 'DSC_0001.NEF' }]),
    b: projectSearchText([{ filename: 'DSC_0107.NEF', subjectNames: ['Red Kite'], tags: ['Bird of Prey'] }, { filename: 'gone.jpg', tags: ['Fox'], removedAt: 1 }]),
  };
  assert.deepEqual(filterProjects(projects, '', text).map((hit) => hit.project.id), ['a', 'b']);
  assert.deepEqual(filterProjects(projects, 'spring', text), [{ project: projects[0], viaPhotos: false }]);
  assert.deepEqual(filterProjects(projects, 'red kite', text), [{ project: projects[1], viaPhotos: true }]);
  assert.deepEqual(filterProjects(projects, 'hide prey', text), [{ project: projects[1], viaPhotos: true }]);
  assert.equal(filterProjects(projects, 'fox', text).length, 0, 'removed photos are not searched');
  assert.equal(filterProjects(projects, 'unicorn', text).length, 0);
});

test('projects sort by last edited, created or name', () => {
  const items = [
    { title: 'Trip 10', createdAt: 3, lastUpdatedAt: 1 },
    { title: 'trip 2', createdAt: 1, lastUpdatedAt: 3 },
    { title: 'Alps', createdAt: 2, lastUpdatedAt: 2 },
  ];
  assert.deepEqual(sortProjects(items, 'edited').map((p) => p.title), ['trip 2', 'Alps', 'Trip 10']);
  assert.deepEqual(sortProjects(items, 'created').map((p) => p.title), ['Trip 10', 'Alps', 'trip 2']);
  assert.deepEqual(sortProjects(items, 'name').map((p) => p.title), ['Alps', 'trip 2', 'Trip 10']);
});

import { applyImportBursts } from './projects';
import { assignBurstGroups } from './cullingEngine';

test('a progressive import in batches ends with the same photos and bursts as adding them all at once', () => {
  // Six shots: a burst of four (one second apart) that straddles the batch boundary, then two lone shots.
  const times = [0, 1000, 2000, 3000, 600_000, 1_200_000];
  const shots = times.map((ms, i) => ({
    ...generateDemoShootFrames(1)[0], id: `file-${i + 1}-p${i}.nef`, stableKey: `local-file://p${i}.nef::1::${i}`,
    filename: `p${i}.nef`, sequenceIndex: i + 1, decision: 'unreviewed' as const,
    exif: { ...generateDemoShootFrames(1)[0].exif, capturedAtMs: 1_700_000_000_000 + ms },
  }));
  const empty = createEmptyProject('shoot', 'Dippers');
  const allAtOnce = appendProjectPhotos(empty, assignBurstGroups(shots), 'imp');

  // Batches as the loader reports them: each is grouped only with what has been read so far.
  let progressive = appendProjectPhotos(empty, assignBurstGroups(shots.slice(0, 2)), 'imp');
  progressive = appendProjectPhotos(progressive, assignBurstGroups(shots.slice(0, 4)).slice(2), 'imp');
  progressive = appendProjectPhotos(progressive, assignBurstGroups(shots).slice(4), 'imp');
  // A decision made during the import must survive the final regrouping.
  progressive = { ...progressive, frames: progressive.frames.map((f, i) => (i === 0 ? { ...f, decision: 'keep' as const } : f)) };
  const finished = applyImportBursts(progressive, assignBurstGroups(shots), 'imp');

  const view = (s: typeof finished) => s.frames.map((f) => [f.id, f.sequenceIndex, f.burstGroupId, f.burstIndex, f.burstCount]);
  assert.deepEqual(view(finished), view(allAtOnce));
  assert.equal(finished.frames[0].decision, 'keep');
  assert.equal(finished.frames.filter((f) => f.burstCount === 4).length, 4, 'the burst across batches is whole again');
  assert.equal(applyImportBursts(finished, assignBurstGroups(shots), 'imp'), finished, 'nothing to change returns the same state');
  assert.equal(applyImportBursts(finished, assignBurstGroups(shots), 'other'), finished, 'other imports are untouched');
});

test('out-of-order photo arrivals retain stable original capture indices and final burst groups', () => {
  const times = [0, 1_000, 2_000, 3_000, 600_000];
  const originals = times.map((time, index) => ({
    ...generateDemoShootFrames(1)[0],
    id: `raw-${index + 1}`, stableKey: `photo-${index + 1}`,
    filename: `p${index + 1}.nef`, sequenceIndex: index + 1,
    decision: 'unreviewed' as const,
    exif: { camera: 'NIKON Z 8', capturedAtMs: 1_700_000_000_000 + time },
  }));
  const initially = createEmptyProject('shoot', 'Flying birds');
  const earlier = { ...initially, frames: [{
    ...originals[0], id: 'existing', stableKey: 'old-photo', sequenceIndex: 10,
  }] };
  const options = { sequenceBase: 10 };
  let inProgress: CullingState = earlier;
  // The third original arrives before the first, which is blocked by slow I/O.
  for (const index of [2, 4, 0, 3, 1]) {
    inProgress = appendProjectPhotos(inProgress, [originals[index]], 'fast', options);
  }
  // Numbered by when they were shot, and listed in that order too, whatever order they finished reading in.
  assert.deepEqual(inProgress.frames.slice(1).map((frame) => frame.sequenceIndex), [11, 12, 13, 14, 15]);
  // The final regroup must correct burst membership without changing the
  // capture position or overwriting a decision made while importing.
  inProgress = { ...inProgress, frames: inProgress.frames.map((frame) =>
    frame.stableKey === 'photo-3' ? { ...frame, decision: 'keep' as const } : frame) };
  const final = applyImportBursts(inProgress, assignBurstGroups(originals), 'fast');
  const byKey = new Map(final.frames.map((frame) => [frame.stableKey, frame]));
  for (const original of originals) {
    const stored = byKey.get(original.stableKey)!;
    assert.equal(stored.sequenceIndex, options.sequenceBase + original.sequenceIndex);
    assert.equal(stored.id, `fast-${original.id}`);
  }
  assert.equal(byKey.get('photo-3')!.decision, 'keep');
  assert.ok([...byKey.values()].filter((frame) => frame.burstCount === 4).length >= 4);
});

test('importedFrameIds names exactly the photos an import added or brought back, asked before or after they arrive', () => {
  const [kept, revivedPhoto, fresh] = generateDemoShootFrames(3).map((frame, index) => ({ ...frame, id: `file-${index + 1}-${frame.filename}` }));
  // A project holding one photo, and one the person removed earlier.
  const earlier = appendProjectPhotos(createEmptyProject('shoot', 'Stags'), [kept, revivedPhoto], 'old');
  const project = { ...earlier, frames: earlier.frames.map((frame) => frame.stableKey === revivedPhoto.stableKey ? { ...frame, removedAt: 0 } : frame) };
  const removedId = project.frames.find((frame) => frame.removedAt != null)!.id;
  const incoming = [revivedPhoto, fresh];

  const before = importedFrameIds(project, incoming, 'imp');
  assert.deepEqual(before, [removedId, storedFrameId('imp', fresh)], 'the removed photo comes back under its old id');
  const after = appendProjectPhotos(project, incoming, 'imp', { sequenceBase: 2 });
  assert.deepEqual(importedFrameIds(after, incoming, 'imp'), before, 'the same ids once the photos are in the project');
  const arrived = new Set(after.frames.filter((frame) => !project.frames.some((old) => old.id === frame.id && old.removedAt == null)).map((frame) => frame.id));
  assert.deepEqual(new Set(before), arrived, 'every id names a photo this import added, and every such photo is named');
  assert.ok(!before.includes(fresh.id), 'never the id the photo was read under');
  // Without the project only the new photos' ids are known.
  assert.deepEqual(importedFrameIds(null, [fresh], 'imp'), [storedFrameId('imp', fresh)]);
});

test('a photo added and then removed during the same import keeps its stored id', () => {
  const [photo] = generateDemoShootFrames(1);
  const added = appendProjectPhotos(createEmptyProject('shoot', 'Stags'), [photo], 'imp');
  const removed = { ...added, frames: added.frames.map((frame) => ({ ...frame, removedAt: 5 })) };
  assert.deepEqual(importedFrameIds(removed, [photo], 'imp'), [storedFrameId('imp', photo)]);
});

test('a photo brought back is waited for until it is shown, not only until its id is in the project', () => {
  // Re-importing a folder after removing a photo: the only addition is that photo, under its old id.
  const photos = generateDemoShootFrames(3).map((frame) => ({ ...frame, isDemo: false, sourceKind: 'file' as const, decision: 'unreviewed' as const }));
  const added = appendProjectPhotos(createEmptyProject('shoot', 'Stags'), photos, 'old');
  const removedId = added.frames[1].id;
  const before = { ...added, frames: added.frames.map((frame) => frame.id === removedId ? { ...frame, removedAt: 0 } : frame) };
  // The import leaves out the files already shown, as useEngineWorkspace does, so only the removed photo is read.
  const incoming = photos.filter((frame) => !before.frames.some((old) => old.stableKey === frame.stableKey && old.removedAt == null));
  const ids = new Set(importedFrameIds(before, incoming, 'again'));
  assert.deepEqual([...ids], [removedId], 'the removed photo comes back under its old id');

  // Its id is already there before the import's update lands, so waiting for the id alone would stop at once and
  // plan nothing: the photo is still marked removed.
  assert.ok(before.frames.some((frame) => frame.id === removedId));
  assert.equal(photosShown(before.frames, ids), false);
  assert.equal(planAutoBatch(before.frames, ids).todo.length, 0);

  const after = appendProjectPhotos(before, incoming, 'again', { sequenceBase: 3 });
  assert.equal(photosShown(after.frames, ids), true);
  assert.deepEqual(planAutoBatch(after.frames, ids).todo.map((frame) => frame.id), [removedId], 'once shown, Auto-pilot plans it');
  assert.equal(photosShown(after.frames, ['not-here']), false);
});

test('when a photo and its virtual copy were both removed, adding the file again brings back the photo', () => {
  const [photo] = generateDemoShootFrames(1);
  const added = appendProjectPhotos(createEmptyProject('shoot', 'Stags'), [photo], 'old');
  const original = added.frames[0];
  const copy = createVirtualCopy(original, added.frames, 'copy-1');
  const removed = { ...added, frames: [original, copy].map((frame) => ({ ...frame, removedAt: 0 })) };
  assert.deepEqual(importedFrameIds(removed, [photo], 'again'), [original.id]);
  const back = appendProjectPhotos(removed, [photo], 'again');
  assert.deepEqual(back.frames.filter((frame) => frame.removedAt == null).map((frame) => frame.id), [original.id]);
  // With only the copy removed (the original is still shown), the file is already in the project: nothing comes back.
  const copyOnly = { ...added, frames: [original, { ...copy, removedAt: 0 }] };
  assert.equal(appendProjectPhotos(copyOnly, [photo], 'again'), copyOnly);
});

test('isStoredForImport names only the ids that import gave out, which the final burst grouping uses', () => {
  const [photo] = generateDemoShootFrames(1);
  assert.equal(isStoredForImport('imp', storedFrameId('imp', photo)), true);
  assert.equal(isStoredForImport('imp', storedFrameId('imp2', photo)), false);
  assert.equal(isStoredForImport('imp', photo.id), false);
  const project = appendProjectPhotos(createEmptyProject('shoot', 'Stags'), [photo], 'imp');
  const grouped = applyImportBursts(project, [{ ...photo, burstGroupId: 'b', burstIndex: 0, burstCount: 2 }], 'imp');
  assert.equal(grouped.frames[0].burstGroupId, 'b-imp');
  assert.equal(applyImportBursts(project, [{ ...photo, burstGroupId: 'b', burstIndex: 0, burstCount: 2 }], 'other'), project);
});
