import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  heading: `Innflutningstímar`,
  hint: `Hve langan tíma hvert skref síðasta innflutnings tók á þessu tæki, til að líma í skýrslu. Engar myndir eða skráaheiti fylgja.`,
  none: `Ekkert hefur verið flutt inn síðan forritið var opnað.`,
  running: (n: number) => plural(n, { one: `Innflutningur á ${n} mynd er enn í gangi. Ef þú afritar núna færðu tímana hingað til.`, other: `Innflutningur á ${n} myndum er enn í gangi. Ef þú afritar núna færðu tímana hingað til.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Síðasti innflutningur: ${n} mynd bætt við á ${seconds} sekúndum.`, other: `Síðasti innflutningur: ${n} myndum bætt við á ${seconds} sekúndum.` }),
  copy: `Afrita innflutningstíma`,
  copied: `Innflutningstímar afritaðir.`,
  copyFailed: `Ekki tókst að afrita. Veldu tímana hér fyrir neðan og afritaðu þá.`,
};
