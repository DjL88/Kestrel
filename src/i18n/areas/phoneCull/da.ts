import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  title: (name: string) => `Muligheder for ${name}`,
  hint: `Hold et foto nede for at lægge det til side eller give det stjerner.`,
  stars: `Stjerner`,
  noStars: `Ingen stjerner`,
  close: `Luk`,
};
