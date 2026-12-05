import type { FragmentDrafts } from './source';
import type { menusChoose } from './menusChoose';

/** Drafts of Choose's panel and selection bar words (`menusChoose.ts`). DRAFT: written for meaning, without a native speaker's check. */
export const menusChooseDrafts: FragmentDrafts<typeof menusChoose> = {
  cy: { loupeSecDetails: "Manylion", loupeSecDecide: "Eich penderfyniad", loupeSecCheck: "Gwirio", selNoEditToCopy: "Nid oes golygiad i'w gopïo ar y llun a ddangosir" },
  da: { loupeSecDetails: "Detaljer", loupeSecDecide: "Din beslutning", loupeSecCheck: "Tjek", selNoEditToCopy: "Det viste foto har ingen redigering at kopiere" },
  de: { loupeSecDetails: "Details", loupeSecDecide: "Ihre Entscheidung", loupeSecCheck: "Prüfen", selNoEditToCopy: "Das angezeigte Foto hat keine Bearbeitung zum Kopieren" },
  es: { loupeSecDetails: "Detalles", loupeSecDecide: "Tu decisión", loupeSecCheck: "Comprobar", selNoEditToCopy: "La foto mostrada no tiene ninguna edición que copiar" },
  fi: { loupeSecDetails: "Tiedot", loupeSecDecide: "Päätöksesi", loupeSecCheck: "Tarkista", selNoEditToCopy: "Näytetyssä kuvassa ei ole kopioitavaa muokkausta" },
  fr: { loupeSecDetails: "Détails", loupeSecDecide: "Votre décision", loupeSecCheck: "Vérifier", selNoEditToCopy: "La photo affichée n'a aucune retouche à copier" },
  ga: { loupeSecDetails: "Sonraí", loupeSecDecide: "Do chinneadh", loupeSecCheck: "Seiceáil", selNoEditToCopy: "Níl aon eagarthóireacht le cóipeáil ar an ngrianghraf a thaispeántar" },
  gd: { loupeSecDetails: "Mion-fhiosrachadh", loupeSecDecide: "Do cho-dhùnadh", loupeSecCheck: "Dearbh", selNoEditToCopy: "Chan eil deasachadh r'a lethbhreac air an dealbh a tha ri fhaicinn" },
  is: { loupeSecDetails: "Upplýsingar", loupeSecDecide: "Ákvörðun þín", loupeSecCheck: "Athuga", selNoEditToCopy: "Myndin sem sést hefur enga breytingu til að afrita" },
  it: { loupeSecDetails: "Dettagli", loupeSecDecide: "La tua decisione", loupeSecCheck: "Controlla", selNoEditToCopy: "La foto mostrata non ha modifiche da copiare" },
  nb: { loupeSecDetails: "Detaljer", loupeSecDecide: "Din beslutning", loupeSecCheck: "Sjekk", selNoEditToCopy: "Bildet som vises har ingen redigering å kopiere" },
  nl: { loupeSecDetails: "Details", loupeSecDecide: "Jouw beslissing", loupeSecCheck: "Controleren", selNoEditToCopy: "De getoonde foto heeft geen bewerking om te kopiëren" },
  pt: { loupeSecDetails: "Detalhes", loupeSecDecide: "A sua decisão", loupeSecCheck: "Verificar", selNoEditToCopy: "A fotografia mostrada não tem edição para copiar" },
  sv: { loupeSecDetails: "Detaljer", loupeSecDecide: "Ditt beslut", loupeSecCheck: "Kontrollera", selNoEditToCopy: "Det visade fotot har ingen redigering att kopiera" },
};
