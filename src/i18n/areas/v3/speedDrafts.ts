import type { FragmentDrafts } from './source';
import type { speed } from './speed';

/**
 * Drafts of the Saving speed words (`speed.ts`) in every full language. DRAFT: written for meaning without a native
 * speaker's check, like the rest of the V3 area. Keep "3.5 GB" and "16 GB" as numbers in each language's own style.
 */
export const speedDrafts: FragmentDrafts<typeof speed> = {
  cy: {
    speedHeading: "Cyflymder cadw", fasterSaves: "Cadw’n gyflymach (yn defnyddio mwy o gof)",
    fasterSavesHint: "Pan fyddwch yn cadw sawl llun, mae’n datblygu dau neu dri ar unwaith, tua dwywaith mor gyflym. Mae pob un wrth ochr y cyntaf yn defnyddio tua 3.5 GB yn fwy o gof, felly trowch hyn ymlaen dim ond os oes gan y cyfrifiadur hwn 16 GB neu fwy. I ffwrdd, datblygir un llun ar y tro.",
    fasterSavesDesktopHint: "Mae’r ap bwrdd gwaith eisoes yn gwirio ei gof rhydd ac yn datblygu mwy o luniau ar unwaith pan fo lle. Nid yw’r switsh hwn yn newid dim yma.",
  },
  gd: {
    speedHeading: "Luaths sàbhalaidh", fasterSaves: "Sàbhaladh nas luaithe (cleachdaidh e barrachd cuimhne)",
    fasterSavesHint: "Nuair a shàbhalas tu grunn dhealbhan, leasaichidh e dhà no trì aig an aon àm, mu dhà uiread cho luath. Cleachdaidh gach fear ri taobh a’ chiad fhir mu 3.5 GB a bharrachd cuimhne, mar sin cuir seo air a-mhàin ma tha 16 GB no barrachd aig a’ choimpiutair seo. Dheth, thèid aon dealbh a leasachadh aig an aon àm.",
    fasterSavesDesktopHint: "Bidh an aplacaid deasga a’ sgrùdadh a cuimhne shaor mar-thà is a’ leasachadh barrachd dhealbhan aig an aon àm nuair a tha àite ann. Chan atharraich an suidse seo dad an-seo.",
  },
  ga: {
    speedHeading: "Luas sábhála", fasterSaves: "Sábháil níos tapúla (úsáideann sé níos mó cuimhne)",
    fasterSavesHint: "Nuair a shábhálann tú roinnt grianghraf, forbraíonn sé dhá cheann nó trí cinn ag an am céanna, thart ar dhá oiread chomh tapa. Úsáideann gach ceann taobh leis an gcéad cheann thart ar 3.5 GB níos mó cuimhne, mar sin cas air seo ach amháin má tá 16 GB nó níos mó ag an ríomhaire seo. As, forbraítear grianghraf amháin ag an am.",
    fasterSavesDesktopHint: "Seiceálann an aip deisce a cuimhne shaor cheana féin agus forbraíonn sí níos mó grianghraf ag an am céanna nuair a bhíonn spás ann. Ní athraíonn an lasc seo aon rud anseo.",
  },
  fr: {
    speedHeading: "Vitesse d’enregistrement", fasterSaves: "Enregistrements plus rapides (utilise plus de mémoire)",
    fasterSavesHint: "Quand vous enregistrez plusieurs photos, en développe deux ou trois à la fois, environ deux fois plus vite. Chacune en plus de la première utilise environ 3,5 Go de mémoire en plus : n’activez ceci que si cet ordinateur a 16 Go ou plus. Désactivé, une photo est développée à la fois.",
    fasterSavesDesktopHint: "L’application de bureau vérifie déjà sa mémoire libre et développe plus de photos à la fois quand il y a de la place. Ce réglage ne change rien ici.",
  },
  de: {
    speedHeading: "Speichertempo", fasterSaves: "Schneller speichern (braucht mehr Arbeitsspeicher)",
    fasterSavesHint: "Beim Speichern mehrerer Fotos werden zwei oder drei gleichzeitig entwickelt, etwa doppelt so schnell. Jedes zusätzliche braucht etwa 3,5 GB mehr Arbeitsspeicher. Schalten Sie dies nur ein, wenn dieser Computer 16 GB oder mehr hat. Aus: ein Foto nach dem anderen.",
    fasterSavesDesktopHint: "Die Desktop-App prüft ihren freien Arbeitsspeicher bereits selbst und entwickelt mehr Fotos gleichzeitig, wenn Platz ist. Dieser Schalter ändert hier nichts.",
  },
  es: {
    speedHeading: "Velocidad al guardar", fasterSaves: "Guardar más rápido (usa más memoria)",
    fasterSavesHint: "Al guardar varias fotos, revela dos o tres a la vez, aproximadamente el doble de rápido. Cada una además de la primera usa unos 3,5 GB más de memoria, así que actívalo solo si este ordenador tiene 16 GB o más. Desactivado, se revela una foto cada vez.",
    fasterSavesDesktopHint: "La aplicación de escritorio ya comprueba su memoria libre y revela más fotos a la vez cuando hay espacio. Este interruptor no cambia nada aquí.",
  },
  nl: {
    speedHeading: "Opslagsnelheid", fasterSaves: "Sneller opslaan (gebruikt meer geheugen)",
    fasterSavesHint: "Als je meerdere foto’s opslaat, worden er twee of drie tegelijk ontwikkeld, ongeveer twee keer zo snel. Elke extra foto gebruikt ongeveer 3,5 GB meer geheugen, dus zet dit alleen aan als deze computer 16 GB of meer heeft. Uit: één foto tegelijk.",
    fasterSavesDesktopHint: "De desktopapp controleert zelf al het vrije geheugen en ontwikkelt meer foto’s tegelijk als er ruimte is. Deze schakelaar verandert hier niets.",
  },
  it: {
    speedHeading: "Velocità di salvataggio", fasterSaves: "Salvataggi più rapidi (usa più memoria)",
    fasterSavesHint: "Quando salvi più foto, ne sviluppa due o tre alla volta, circa il doppio più veloce. Ognuna oltre la prima usa circa 3,5 GB di memoria in più, quindi attivalo solo se questo computer ha 16 GB o più. Disattivato, si sviluppa una foto alla volta.",
    fasterSavesDesktopHint: "L’app desktop controlla già la memoria libera e sviluppa più foto alla volta quando c’è spazio. Questo interruttore qui non cambia nulla.",
  },
  pt: {
    speedHeading: "Velocidade de gravação", fasterSaves: "Gravações mais rápidas (usa mais memória)",
    fasterSavesHint: "Ao gravar várias fotos, revela duas ou três de cada vez, cerca do dobro da velocidade. Cada uma além da primeira usa cerca de 3,5 GB de memória a mais, por isso ative isto só se este computador tiver 16 GB ou mais. Desativado, revela-se uma foto de cada vez.",
    fasterSavesDesktopHint: "A aplicação de computador já verifica a memória livre e revela mais fotos de cada vez quando há espaço. Este interruptor não muda nada aqui.",
  },
  da: {
    speedHeading: "Gemmehastighed", fasterSaves: "Hurtigere gem (bruger mere hukommelse)",
    fasterSavesHint: "Når du gemmer flere fotos, fremkaldes to eller tre ad gangen, omtrent dobbelt så hurtigt. Hvert ekstra foto bruger omkring 3,5 GB mere hukommelse, så slå det kun til, hvis computeren har 16 GB eller mere. Fra: ét foto ad gangen.",
    fasterSavesDesktopHint: "Skrivebordsappen tjekker allerede selv sin ledige hukommelse og fremkalder flere fotos ad gangen, når der er plads. Denne kontakt ændrer intet her.",
  },
  sv: {
    speedHeading: "Sparhastighet", fasterSaves: "Snabbare sparande (använder mer minne)",
    fasterSavesHint: "När du sparar flera foton framkallas två eller tre åt gången, ungefär dubbelt så snabbt. Varje extra foto använder ungefär 3,5 GB mer minne, så slå bara på detta om datorn har 16 GB eller mer. Av: ett foto åt gången.",
    fasterSavesDesktopHint: "Skrivbordsappen kontrollerar redan själv sitt lediga minne och framkallar fler foton åt gången när det finns plats. Den här brytaren ändrar inget här.",
  },
  nb: {
    speedHeading: "Lagringshastighet", fasterSaves: "Raskere lagring (bruker mer minne)",
    fasterSavesHint: "Når du lagrer flere bilder, fremkalles to eller tre om gangen, omtrent dobbelt så raskt. Hvert ekstra bilde bruker omtrent 3,5 GB mer minne, så slå dette på bare hvis datamaskinen har 16 GB eller mer. Av: ett bilde om gangen.",
    fasterSavesDesktopHint: "Skrivebordsappen sjekker allerede sitt ledige minne og fremkaller flere bilder om gangen når det er plass. Denne bryteren endrer ingenting her.",
  },
  fi: {
    speedHeading: "Tallennusnopeus", fasterSaves: "Nopeampi tallennus (käyttää enemmän muistia)",
    fasterSavesHint: "Kun tallennat useita kuvia, kehitetään kaksi tai kolme kerralla, noin kaksi kertaa nopeammin. Jokainen ensimmäisen lisäksi kehitettävä kuva vie noin 3,5 Gt enemmän muistia, joten ota tämä käyttöön vain, jos tietokoneessa on 16 Gt tai enemmän. Pois päältä: yksi kuva kerrallaan.",
    fasterSavesDesktopHint: "Työpöytäsovellus tarkistaa jo itse vapaan muistinsa ja kehittää useampia kuvia kerralla, kun tilaa on. Tämä kytkin ei muuta täällä mitään.",
  },
  is: {
    speedHeading: "Vistunarhraði", fasterSaves: "Hraðari vistun (notar meira minni)",
    fasterSavesHint: "Þegar þú vistar margar myndir eru tvær eða þrjár framkallaðar í einu, um það bil tvöfalt hraðar. Hver aukamynd notar um 3,5 GB meira minni, svo kveiktu aðeins á þessu ef tölvan hefur 16 GB eða meira. Slökkt: ein mynd í einu.",
    fasterSavesDesktopHint: "Skjáborðsforritið athugar nú þegar laust minni sjálft og framkallar fleiri myndir í einu þegar pláss er. Þessi rofi breytir engu hér.",
  },
};
