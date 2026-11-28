import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** German (Sie). DRAFT: written without a native speaker's check. */
export const de: AreaTranslation<typeof source> = {
  title: (name: string) => `Optionen für ${name}`,
  hint: `Halten Sie ein Foto gedrückt, um es zurückzustellen oder ihm Sterne zu geben.`,
  stars: `Sterne`,
  noStars: `Keine Sterne`,
  close: `Schließen`,
};
