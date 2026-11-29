import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  button: `Deiseil airson Instagram`,
  hint: `Deasaichidh e an dealbh seo, cuiridh e frèam air agus sàbhailidh e airson Instagram e ann an aon cheum.`,
  start: (n: number) => plural(n, { one: `Ag ullachadh ${n} dealbh airson Instagram.`, other: `Ag ullachadh ${n} dealbhan airson Instagram.` }),
  saved: (n: number) => plural(n, { one: `Chaidh ${n} dealbh a shàbhaladh airson Instagram.`, other: `Chaidh ${n} dealbhan a shàbhaladh airson Instagram.` }),
  portrait: `Air a fhrèamadh 4:5 mun chuspair.`,
  square: `Air a fhrèamadh ceàrnagach mun chuspair.`,
  whole: `Tha an dealbh slàn ga chumail, oir ghearradh frèam nas teinne an cuspair.`,
  noSubject: `Cha deach cuspair soilleir a lorg, mar sin tha an dealbh slàn ga chumail.`,
  tooTall: `Tha an dealbh nas àirde na sheallas Instagram, mar sin tha am meadhan air a fhrèamadh 4:5.`,
  keptFrame: `Tha am frèam Instagram a bha air mu thràth ga chumail.`,
  wide: `Tha e nas leatha na sheallas Instagram, mar sin gearraidh Instagram na taobhan.`,
  tall: `Tha e nas àirde na sheallas Instagram, mar sin gearraidh Instagram am mullach agus am bonn.`,
  autoApplied: `Chaidh deasachadh fèin-obrachail a chur an sàs.`,
  keptEdit: `Tha an deasachadh a bha air an dealbh seo mu thràth ga chumail.`,
  choose: `Tagh dealbh an toiseach.`,
  running: `Tha Deiseil airson Instagram fhathast ag obair. Fuirich gus an crìochnaich e.`,
  failed: (name: string) => `Cha b' urrainn ${name} ullachadh airson Instagram. Cha deach faidhle a shàbhaladh air a shon.`,
};
