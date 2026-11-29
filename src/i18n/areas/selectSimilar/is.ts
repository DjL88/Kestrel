import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Icelandic. DRAFT: written without a native speaker's check. */
export const is: AreaTranslation<typeof source> = {
  tool: `Velja svipað svæði`,
  about: `Velur aðliggjandi díla með svipaðan lit og birtu og bletturinn sem þú ýtir á. Það finnur hvorki né afmarkar myndefnið.`,
  start: `Velja svipað svæði`,
  reading: `Verið er að undirbúa myndina…`,
  ready: `Ýttu á svæði á myndinni. Aðliggjandi dílar með svipaðan lit og birtu eru valdir.`,
  removeHint: `Í Fjarlægja-ham, eða með Alt niðri, fjarlægir ýting svæði.`,
  working: `Verið er að uppfæra valið…`,
  scope: `Það sem þú ýtir á`,
  scopeObject: `Hlutur eða flötur`,
  scopeBackground: `Himinn eða bakgrunnur`,
  scopeNote: `Himinn eða bakgrunnur fylgir mjúkum litabreytingum, eins og á himni. Á myndefni getur það dreifst of langt.`,
  areas: (n: number) => `Valin svæði: ${n}`,
  newArea: `Nýtt svæði`,
  tapLayer: `Ýttu hér til að velja svipað svæði`,
  keyboard: `Örvalyklarnir færa bendilinn. Enter velur þar; Alt og Enter fjarlægja svæði.`,
  nothing: `Ekkert var valið þar. Prófaðu annan stað.`,
  spreads: (pct: number) => `Svæðið náði yfir meira en ${pct}% af myndinni, svo engu var breytt. Fyrir himin eða bakgrunn skaltu velja Himinn eða bakgrunnur.`,
  large: (pct: number) => `Valið nær yfir um ${pct}% af myndinni. Skoðaðu það áður en þú breytir.`,
  failed: `Velja svipað svæði stöðvaðist. Engu var breytt.`,
  layerName: `Svipað svæði`,
  layerNameOutside: `Utan við svipaða svæðið`,
  nextTap: (scope: string) => `Næsta ýting: ${scope}.`,
};
