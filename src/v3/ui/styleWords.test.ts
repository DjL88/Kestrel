import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANGUAGES } from '../../core/locale';
import { AREA_STYLES, BUILT_IN_STYLES, type Style } from '../../core/styles';
import { v3Area, v3TextFor } from '../../i18n/areas/v3';
import { builtInStyleWords } from '../../i18n/areas/v3/builtInStyleWords';
import { styleName } from './tools/styleWords';

test('every shipped global preset resolves by ID in every supported locale, with no missing full-language entry', () => {
  const keyByName = new Map(Object.entries(builtInStyleWords).map(([key, name]) => [name as string, key as keyof typeof builtInStyleWords]));
  const before = structuredClone(BUILT_IN_STYLES);
  const used = new Set<string>();
  for (const style of BUILT_IN_STYLES) {
    const key = keyByName.get(style.name);
    assert.ok(key, `missing source name for ${style.id}`);
    used.add(key);
    for (const { code } of LANGUAGES) {
      const words = v3TextFor(code);
      const fromDraft = v3Area.translations[code] as Partial<Record<typeof key, string>> | undefined;
      if (!code.startsWith('en') && code !== 'fr-CA') assert.ok(fromDraft?.[key]?.trim(), `${code} ${style.id}`);
      // Vary the stored name to prove the lookup does not depend on the English title.
      assert.equal(styleName({ ...style, name: 'not the source name' }, words), words[key], `${code} ${style.id}`);
      if (code === 'en-GB') assert.equal(words[key], style.name);
    }
  }
  assert.equal(used.size, keyByName.size);
  assert.equal(new Set(BUILT_IN_STYLES.map(({ id }) => id)).size, BUILT_IN_STYLES.length);
  assert.deepEqual(BUILT_IN_STYLES, before, 'display translation does not mutate the IDs, names or recipes');
});

test('already-localised area presets stay localised; user and incoming names are preserved even with a matching ID', () => {
  const words = v3TextFor('fr');
  assert.deepEqual(AREA_STYLES.map((style) => styleName(style, words)), [words.styleAreaDramaticSky, words.styleAreaSubjectPop, words.styleAreaSoftBackground]);
  const shipped = BUILT_IN_STYLES[0];
  for (const source of ['mine', 'library', 'community'] as const) {
    const custom: Style = { ...shipped, source, name: "Dave's Natural" };
    assert.equal(styleName(custom, words), custom.name);
  }
  assert.equal(styleName({ ...shipped, id: 'unknown', name: 'Future style' }, words), 'Future style');
  assert.equal(styleName({ ...shipped, id: 'toString', name: 'Future style' }, words), 'Future style');
});
