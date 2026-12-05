import type { FragmentDrafts } from './source';
import type { tagFilter } from './tagFilter';

/** Drafts of the tag filter words (`tagFilter.ts`). DRAFT: written for meaning, without a native speaker's check. */
export const tagFilterDrafts: FragmentDrafts<typeof tagFilter> = {
  cy: { tagFilterLabel: "Allweddair neu gasgliad", tipTagFilter: "Dangos y lluniau gyda'r allweddair hwn neu yn y casgliad hwn yn unig.", tagFilterKeywords: "Allweddeiriau", tagFilterCollections: "Casgliadau" },
  da: { tagFilterLabel: "Nøgleord eller samling", tipTagFilter: "Vis kun fotos med dette nøgleord eller i denne samling.", tagFilterKeywords: "Nøgleord", tagFilterCollections: "Samlinger" },
  de: { tagFilterLabel: "Stichwort oder Sammlung", tipTagFilter: "Nur Fotos mit diesem Stichwort oder in dieser Sammlung zeigen.", tagFilterKeywords: "Stichwörter", tagFilterCollections: "Sammlungen" },
  es: { tagFilterLabel: "Palabra clave o colección", tipTagFilter: "Mostrar solo las fotos con esta palabra clave o en esta colección.", tagFilterKeywords: "Palabras clave", tagFilterCollections: "Colecciones" },
  fi: { tagFilterLabel: "Avainsana tai kokoelma", tipTagFilter: "Näytä vain kuvat, joilla on tämä avainsana tai jotka ovat tässä kokoelmassa.", tagFilterKeywords: "Avainsanat", tagFilterCollections: "Kokoelmat" },
  fr: { tagFilterLabel: "Mot-clé ou collection", tipTagFilter: "N’afficher que les photos avec ce mot-clé ou dans cette collection.", tagFilterKeywords: "Mots-clés", tagFilterCollections: "Collections" },
  ga: { tagFilterLabel: "Eochairfhocal nó bailiúchán", tipTagFilter: "Taispeáin na grianghraif leis an eochairfhocal seo nó sa bhailiúchán seo amháin.", tagFilterKeywords: "Eochairfhocail", tagFilterCollections: "Bailiúcháin" },
  gd: { tagFilterLabel: "Prìomh-fhacal no cruinneachadh", tipTagFilter: "Seall dìreach na dealbhan leis a’ phrìomh-fhacal seo no san cruinneachadh seo.", tagFilterKeywords: "Prìomh-fhaclan", tagFilterCollections: "Cruinneachaidhean" },
  is: { tagFilterLabel: "Lykilorð eða safn", tipTagFilter: "Sýna aðeins myndir með þessu lykilorði eða í þessu safni.", tagFilterKeywords: "Lykilorð", tagFilterCollections: "Söfn" },
  it: { tagFilterLabel: "Parola chiave o raccolta", tipTagFilter: "Mostra solo le foto con questa parola chiave o in questa raccolta.", tagFilterKeywords: "Parole chiave", tagFilterCollections: "Raccolte" },
  nb: { tagFilterLabel: "Nøkkelord eller samling", tipTagFilter: "Vis bare bilder med dette nøkkelordet eller i denne samlingen.", tagFilterKeywords: "Nøkkelord", tagFilterCollections: "Samlinger" },
  nl: { tagFilterLabel: "Trefwoord of collectie", tipTagFilter: "Alleen foto’s met dit trefwoord of in deze collectie tonen.", tagFilterKeywords: "Trefwoorden", tagFilterCollections: "Collecties" },
  pt: { tagFilterLabel: "Palavra-chave ou coleção", tipTagFilter: "Mostrar só as fotos com esta palavra-chave ou nesta coleção.", tagFilterKeywords: "Palavras-chave", tagFilterCollections: "Coleções" },
  sv: { tagFilterLabel: "Nyckelord eller samling", tipTagFilter: "Visa bara foton med detta nyckelord eller i denna samling.", tagFilterKeywords: "Nyckelord", tagFilterCollections: "Samlingar" },
};
