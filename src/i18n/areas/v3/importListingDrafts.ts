import type { FragmentDrafts } from './source';
import type { importListing } from './importListing';

/**
 * Drafts of the import-listing words (`importListing.ts`) in every full language. DRAFT: written for meaning, without a
 * native speaker's check, like the rest of the V3 area.
 */
export const importListingDrafts: FragmentDrafts<typeof importListing> = {
  cy: { jobListingTitle: "Yn dod o hyd i'ch lluniau", jobListingStarted: "Yn edrych drwy'r hyn a ddewisoch", jobListingCount: "Wedi gwirio {done} o {total}", msgStillListing: "Yn dal i ddod o hyd i'r lluniau a ddewisoch. Byddant yn ymddangos cyn gynted ag y bydd y rhestr yn barod." },
  da: { jobListingTitle: "Finder dine fotos", jobListingStarted: "Gennemgår det, du valgte", jobListingCount: "Tjekket {done} af {total}", msgStillListing: "Finder stadig de fotos, du valgte. De vises, så snart listen er klar." },
  de: { jobListingTitle: "Deine Fotos werden gesucht", jobListingStarted: "Deine Auswahl wird durchgesehen", jobListingCount: "{done} von {total} geprüft", msgStillListing: "Die gewählten Fotos werden noch gesucht. Sie erscheinen, sobald die Liste fertig ist." },
  es: { jobListingTitle: "Buscando tus fotos", jobListingStarted: "Revisando lo que elegiste", jobListingCount: "Revisadas {done} de {total}", msgStillListing: "Aún buscando las fotos que elegiste. Aparecerán en cuanto la lista esté lista." },
  fi: { jobListingTitle: "Kuviasi etsitään", jobListingStarted: "Valintaasi käydään läpi", jobListingCount: "Tarkistettu {done}/{total}", msgStillListing: "Valitsemiasi kuvia etsitään vielä. Ne näkyvät heti, kun luettelo on valmis." },
  fr: { jobListingTitle: "Recherche de vos photos", jobListingStarted: "Examen de votre sélection", jobListingCount: "{done} sur {total} vérifiées", msgStillListing: "Recherche des photos choisies en cours. Elles apparaîtront dès que la liste sera prête." },
  ga: { jobListingTitle: "Do ghrianghraif á n-aimsiú", jobListingStarted: "Ag dul tríd an méid a roghnaigh tú", jobListingCount: "{done} as {total} seiceáilte", msgStillListing: "Fós ag aimsiú na ngrianghraf a roghnaigh tú. Beidh siad le feiceáil chomh luath agus a bheidh an liosta réidh." },
  gd: { jobListingTitle: "A' lorg nan dealbhan agad", jobListingStarted: "A' dol tro na thagh thu", jobListingCount: "Chaidh {done} à {total} a sgrùdadh", msgStillListing: "Fhathast a' lorg nan dealbhan a thagh thu. Nochdaidh iad cho luath 's a bhios an liosta deiseil." },
  is: { jobListingTitle: "Leitar að myndunum þínum", jobListingStarted: "Fer yfir það sem þú valdir", jobListingCount: "Athugaðar {done} af {total}", msgStillListing: "Enn að leita að myndunum sem þú valdir. Þær birtast um leið og listinn er tilbúinn." },
  it: { jobListingTitle: "Ricerca delle tue foto", jobListingStarted: "Controllo di ciò che hai scelto", jobListingCount: "Controllate {done} di {total}", msgStillListing: "Ricerca delle foto scelte ancora in corso. Appariranno appena l'elenco sarà pronto." },
  nb: { jobListingTitle: "Finner bildene dine", jobListingStarted: "Går gjennom det du valgte", jobListingCount: "Sjekket {done} av {total}", msgStillListing: "Finner fortsatt bildene du valgte. De vises så snart listen er klar." },
  nl: { jobListingTitle: "Je foto's zoeken", jobListingStarted: "Je keuze doorlopen", jobListingCount: "{done} van {total} gecontroleerd", msgStillListing: "De gekozen foto's worden nog gezocht. Ze verschijnen zodra de lijst klaar is." },
  pt: { jobListingTitle: "A encontrar as suas fotos", jobListingStarted: "A percorrer o que escolheu", jobListingCount: "Verificadas {done} de {total}", msgStillListing: "Ainda a encontrar as fotos que escolheu. Aparecem assim que a lista estiver pronta." },
  sv: { jobListingTitle: "Hittar dina foton", jobListingStarted: "Går igenom det du valde", jobListingCount: "Kontrollerat {done} av {total}", msgStillListing: "Hittar fortfarande fotona du valde. De visas så snart listan är klar." },
};
