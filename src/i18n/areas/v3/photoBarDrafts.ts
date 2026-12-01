import type { FragmentDrafts } from './source';
import type { photoBar } from './photoBar';

/**
 * Drafts of the photo bar words (`photoBar.ts`) in every full language. DRAFT: written for meaning, without a native
 * speaker's check, like the rest of the V3 area.
 */
export const photoBarDrafts: FragmentDrafts<typeof photoBar> = {
  cy: { viewMenu: "Gwedd", viewMenuTip: "Mwy o ffyrdd o weld y llun: beth sydd wedi'i dynnu arno, stribed y dewisiadau, Ffocws", viewMenuLabel: "Dewisiadau gwedd", photoShows: "Dangos" },
  gd: { viewMenu: "Sealladh", viewMenuTip: "Barrachd dhòighean air an dealbh fhaicinn: na tha air a tharraing air, stiall nan taghaidhean, Fòcas", viewMenuLabel: "Roghainnean seallaidh", photoShows: "Seall" },
  ga: { viewMenu: "Amharc", viewMenuTip: "Tuilleadh bealaí chun an grianghraf a fheiceáil: a bhfuil tarraingthe air, stiall na roghanna, Fócas", viewMenuLabel: "Roghanna amhairc", photoShows: "Taispeáin" },
  fr: { viewMenu: "Affichage", viewMenuTip: "D'autres façons de voir la photo : ce qui est dessiné dessus, le bandeau des choix, Focus", viewMenuLabel: "Options d'affichage", photoShows: "Afficher" },
  de: { viewMenu: "Ansicht", viewMenuTip: "Weitere Ansichten des Fotos: was darauf gezeichnet ist, der Auswahlstreifen, Fokus", viewMenuLabel: "Ansichtsoptionen", photoShows: "Zeigen" },
  es: { viewMenu: "Vista", viewMenuTip: "Más formas de ver la foto: lo que se dibuja encima, la tira de elegidas, Enfoque", viewMenuLabel: "Opciones de vista", photoShows: "Mostrar" },
  nl: { viewMenu: "Weergave", viewMenuTip: "Meer manieren om de foto te bekijken: wat erop getekend is, de strook met keuzes, Focus", viewMenuLabel: "Weergaveopties", photoShows: "Tonen" },
  it: { viewMenu: "Vista", viewMenuTip: "Altri modi di vedere la foto: cosa c'è disegnato sopra, la striscia delle scelte, Focus", viewMenuLabel: "Opzioni di vista", photoShows: "Mostra" },
  pt: { viewMenu: "Vista", viewMenuTip: "Mais formas de ver a fotografia: o que está desenhado nela, a faixa das escolhas, Foco", viewMenuLabel: "Opções de vista", photoShows: "Mostrar" },
  da: { viewMenu: "Visning", viewMenuTip: "Flere måder at se billedet på: hvad der er tegnet på det, strimlen med valg, Fokus", viewMenuLabel: "Visningsindstillinger", photoShows: "Vis" },
  sv: { viewMenu: "Visning", viewMenuTip: "Fler sätt att se bilden: vad som är ritat på den, remsan med val, Fokus", viewMenuLabel: "Visningsalternativ", photoShows: "Visa" },
  nb: { viewMenu: "Visning", viewMenuTip: "Flere måter å se bildet på: det som er tegnet på det, stripen med valg, Fokus", viewMenuLabel: "Visningsvalg", photoShows: "Vis" },
  fi: { viewMenu: "Näkymä", viewMenuTip: "Lisää tapoja katsoa kuvaa: mitä siihen on piirretty, valintojen nauha, Fokus", viewMenuLabel: "Näkymän valinnat", photoShows: "Näytä" },
  is: { viewMenu: "Skoðun", viewMenuTip: "Fleiri leiðir til að skoða myndina: það sem er teiknað á hana, ræma valinna mynda, Fókus", viewMenuLabel: "Skoðunarvalkostir", photoShows: "Sýna" },
};
