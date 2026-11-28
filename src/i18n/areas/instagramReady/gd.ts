import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Scottish Gaelic. DRAFT: written without a native speaker's check. */
export const gd: AreaTranslation<typeof source> = {
  button: `Deiseil airson Instagram`,
  hint: `Deasaichidh e an dealbh seo, cuiridh e frèam air agus sàbhailidh e airson Instagram e ann an aon cheum.`,
  start: (n: number) => plural(n, { one: `Ag ullachadh ${n} dealbh airson Instagram.`, other: `Ag ullachadh ${n} dealbhan airson Instagram.` }),
  portrait: `Air a fhrèamadh 4:5 mun chuspair.`,
  square: `Air a fhrèamadh ceàrnagach mun chuspair.`,
  whole: `Tha an dealbh slàn ga chumail, oir ghearradh frèam nas teinne an cuspair.`,
  noSubject: `Cha deach cuspair soilleir a lorg, mar sin tha an dealbh slàn ga chumail.`,
  tooTall: `Tha an dealbh nas àirde na sheallas Instagram, mar sin tha am meadhan air a fhrèamadh 4:5.`,
  ownFrame: `Tha am frèam Instagram agad fhèin ga chumail.`,
  wide: `Tha e nas leatha na sheallas Instagram, mar sin gearraidh Instagram na taobhan.`,
  autoApplied: `Chaidh deasachadh fèin-obrachail a chur an sàs.`,
  ownEdit: `Tha an deasachadh agad fhèin ga chumail.`,
  choose: `Tagh dealbh an toiseach.`,
  running: `Tha Deiseil airson Instagram fhathast ag obair. Fuirich gus an crìochnaich e.`,
  failed: (name: string) => `Cha b' urrainn ${name} ullachadh airson Instagram. Cha deach dad atharrachadh.`,
};
