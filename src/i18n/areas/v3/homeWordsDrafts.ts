import type { FragmentDrafts } from './source';
import type { homeWords } from './homeWords';

/**
 * Drafts of the home screen's words (`homeWords.ts`) in every full language. DRAFT: written for meaning, without a
 * native speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is.
 */
export const homeWordsDrafts: FragmentDrafts<typeof homeWords> = {
  cy: {
    homeCarryOnEdit: "Parhau yn Golygu", homeSubjects: "Eich pynciau",
    homeSubjectsNote: "Dim ond enwau a deipiwyd neu a gadarnhawyd gennych. Mae dyfaliadau'n aros yn Dewis i'w gwirio.",
    homePlaces: "Lleoedd", homePlacesNote: "O'r lleoliad yn eich ffeiliau, wedi'i gyfrifo ar y ddyfais hon.",
    homeSeeAll: "Gweld y cyfan", homeSeeAllSubjects: "Gweld pob pwnc yn Dewis", homeSeeAllPlaces: "Gweld pob lle yn Dewis",
    homeSearchProjects: "Chwilio prosiectau", homeSearchNone: "Does dim enw prosiect â “{text}” ynddo.",
  },
  gd: {
    homeCarryOnEdit: "Lean ort ann an Deasaich", homeSubjects: "Na cuspairean agad",
    homeSubjectsNote: "Dìreach ainmean a sgrìobh no a dhearbh thu. Fuirichidh tomhasan ann an Tagh gus an tèid an sgrùdadh.",
    homePlaces: "Àiteachan", homePlacesNote: "On àite anns na faidhlichean agad, air obrachadh a-mach air an uidheam seo.",
    homeSeeAll: "Seall na h-uile", homeSeeAllSubjects: "Seall a h-uile cuspair ann an Tagh", homeSeeAllPlaces: "Seall a h-uile àite ann an Tagh",
    homeSearchProjects: "Lorg pròiseactan", homeSearchNone: "Chan eil “{text}” ann an ainm pròiseict sam bith.",
  },
  ga: {
    homeCarryOnEdit: "Lean ar aghaidh le Cuir in eagar", homeSubjects: "Do chuid ábhar",
    homeSubjectsNote: "Ainmneacha a chlóscríobh nó a dhearbhaigh tú amháin. Fanann buille faoi thuairim i Roghnaigh le seiceáil.",
    homePlaces: "Áiteanna", homePlacesNote: "Ón suíomh i do chomhaid, oibrithe amach ar an ngléas seo.",
    homeSeeAll: "Féach gach ceann", homeSeeAllSubjects: "Féach gach ábhar i Roghnaigh", homeSeeAllPlaces: "Féach gach áit i Roghnaigh",
    homeSearchProjects: "Cuardaigh tionscadail", homeSearchNone: "Níl “{text}” in ainm aon tionscadail.",
  },
  fr: {
    homeCarryOnEdit: "Continuer dans Retoucher", homeSubjects: "Vos sujets",
    homeSubjectsNote: "Seulement les noms que vous avez saisis ou confirmés. Les suppositions attendent dans Choisir d'être vérifiées.",
    homePlaces: "Lieux", homePlacesNote: "D'après la position dans vos fichiers, calculée sur cet appareil.",
    homeSeeAll: "Tout voir", homeSeeAllSubjects: "Voir tous les sujets dans Choisir", homeSeeAllPlaces: "Voir tous les lieux dans Choisir",
    homeSearchProjects: "Rechercher des projets", homeSearchNone: "Aucun nom de projet ne contient « {text} ».",
  },
  de: {
    homeCarryOnEdit: "In Bearbeiten weitermachen", homeSubjects: "Ihre Motive",
    homeSubjectsNote: "Nur Namen, die Sie eingegeben oder bestätigt haben. Vermutungen warten in Auswählen auf Ihre Prüfung.",
    homePlaces: "Orte", homePlacesNote: "Aus dem Standort in Ihren Dateien, auf diesem Gerät ermittelt.",
    homeSeeAll: "Alle anzeigen", homeSeeAllSubjects: "Alle Motive in Auswählen anzeigen", homeSeeAllPlaces: "Alle Orte in Auswählen anzeigen",
    homeSearchProjects: "Projekte suchen", homeSearchNone: "Kein Projektname enthält „{text}“.",
  },
  es: {
    homeCarryOnEdit: "Seguir en Editar", homeSubjects: "Tus temas",
    homeSubjectsNote: "Solo los nombres que escribiste o confirmaste. Las suposiciones esperan en Elegir a que las revises.",
    homePlaces: "Lugares", homePlacesNote: "A partir de la ubicación de tus archivos, calculada en este dispositivo.",
    homeSeeAll: "Ver todo", homeSeeAllSubjects: "Ver todos los temas en Elegir", homeSeeAllPlaces: "Ver todos los lugares en Elegir",
    homeSearchProjects: "Buscar proyectos", homeSearchNone: "Ningún nombre de proyecto contiene «{text}».",
  },
  nl: {
    homeCarryOnEdit: "Verder in Bewerken", homeSubjects: "Je onderwerpen",
    homeSubjectsNote: "Alleen namen die je typte of bevestigde. Gissingen wachten in Kiezen om gecontroleerd te worden.",
    homePlaces: "Plaatsen", homePlacesNote: "Uit de locatie in je bestanden, op dit apparaat bepaald.",
    homeSeeAll: "Alles zien", homeSeeAllSubjects: "Alle onderwerpen zien in Kiezen", homeSeeAllPlaces: "Alle plaatsen zien in Kiezen",
    homeSearchProjects: "Projecten zoeken", homeSearchNone: "Geen projectnaam bevat ‘{text}’.",
  },
  it: {
    homeCarryOnEdit: "Continua in Modifica", homeSubjects: "I tuoi soggetti",
    homeSubjectsNote: "Solo i nomi che hai scritto o confermato. Le ipotesi aspettano in Scegli di essere controllate.",
    homePlaces: "Luoghi", homePlacesNote: "Dalla posizione nei tuoi file, calcolata su questo dispositivo.",
    homeSeeAll: "Vedi tutto", homeSeeAllSubjects: "Vedi tutti i soggetti in Scegli", homeSeeAllPlaces: "Vedi tutti i luoghi in Scegli",
    homeSearchProjects: "Cerca progetti", homeSearchNone: "Nessun nome di progetto contiene «{text}».",
  },
  pt: {
    homeCarryOnEdit: "Continuar em Editar", homeSubjects: "Os seus temas",
    homeSubjectsNote: "Só os nomes que escreveu ou confirmou. As suposições esperam em Escolher para serem verificadas.",
    homePlaces: "Locais", homePlacesNote: "A partir da localização nos seus ficheiros, calculada neste dispositivo.",
    homeSeeAll: "Ver tudo", homeSeeAllSubjects: "Ver todos os temas em Escolher", homeSeeAllPlaces: "Ver todos os locais em Escolher",
    homeSearchProjects: "Pesquisar projetos", homeSearchNone: "Nenhum nome de projeto contém «{text}».",
  },
  da: {
    homeCarryOnEdit: "Fortsæt i Rediger", homeSubjects: "Dine motiver",
    homeSubjectsNote: "Kun navne, du har skrevet eller bekræftet. Gæt venter i Vælg på at blive tjekket.",
    homePlaces: "Steder", homePlacesNote: "Ud fra placeringen i dine filer, beregnet på denne enhed.",
    homeSeeAll: "Se alle", homeSeeAllSubjects: "Se alle motiver i Vælg", homeSeeAllPlaces: "Se alle steder i Vælg",
    homeSearchProjects: "Søg i projekter", homeSearchNone: "Intet projektnavn indeholder “{text}”.",
  },
  sv: {
    homeCarryOnEdit: "Fortsätt i Redigera", homeSubjects: "Dina motiv",
    homeSubjectsNote: "Bara namn som du skrivit eller bekräftat. Gissningar väntar i Välj på att kontrolleras.",
    homePlaces: "Platser", homePlacesNote: "Från platsen i dina filer, beräknad på den här enheten.",
    homeSeeAll: "Visa alla", homeSeeAllSubjects: "Visa alla motiv i Välj", homeSeeAllPlaces: "Visa alla platser i Välj",
    homeSearchProjects: "Sök projekt", homeSearchNone: "Inget projektnamn innehåller ”{text}”.",
  },
  nb: {
    homeCarryOnEdit: "Fortsett i Rediger", homeSubjects: "Dine motiver",
    homeSubjectsNote: "Bare navn du har skrevet eller bekreftet. Gjetninger venter i Velg på å bli sjekket.",
    homePlaces: "Steder", homePlacesNote: "Fra posisjonen i filene dine, beregnet på denne enheten.",
    homeSeeAll: "Se alle", homeSeeAllSubjects: "Se alle motiver i Velg", homeSeeAllPlaces: "Se alle steder i Velg",
    homeSearchProjects: "Søk i prosjekter", homeSearchNone: "Ingen prosjektnavn inneholder «{text}».",
  },
  fi: {
    homeCarryOnEdit: "Jatka Muokkaa-näkymässä", homeSubjects: "Kohteesi",
    homeSubjectsNote: "Vain nimet, jotka kirjoitit tai vahvistit. Arvaukset odottavat Valitse-näkymässä tarkistusta.",
    homePlaces: "Paikat", homePlacesNote: "Tiedostojesi sijainnista, laskettu tällä laitteella.",
    homeSeeAll: "Näytä kaikki", homeSeeAllSubjects: "Näytä kaikki kohteet Valitse-näkymässä", homeSeeAllPlaces: "Näytä kaikki paikat Valitse-näkymässä",
    homeSearchProjects: "Hae projekteja", homeSearchNone: "Minkään projektin nimessä ei ole ”{text}”.",
  },
  is: {
    homeCarryOnEdit: "Halda áfram í Breyta", homeSubjects: "Viðfangsefnin þín",
    homeSubjectsNote: "Aðeins nöfn sem þú skrifaðir eða staðfestir. Ágiskanir bíða í Velja eftir að vera yfirfarnar.",
    homePlaces: "Staðir", homePlacesNote: "Út frá staðsetningunni í skránum þínum, reiknað í þessu tæki.",
    homeSeeAll: "Sjá allt", homeSeeAllSubjects: "Sjá öll viðfangsefni í Velja", homeSeeAllPlaces: "Sjá alla staði í Velja",
    homeSearchProjects: "Leita í verkefnum", homeSearchNone: "Ekkert verkefnisheiti inniheldur „{text}“.",
  },
};
