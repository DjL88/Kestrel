import type { DraftLanguage, FragmentDrafts } from './source';
import { shareOverlay } from './shareOverlay';
import { draftLines } from './shareFinishDrafts';

/**
 * Drafts of the Share overlay-placing words (`shareOverlay.ts`) in every full language. DRAFT: written for meaning
 * without a native speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is; key names
 * (Ctrl+C, Alt, Esc, Enter, T, W) stay as on the keyboard.
 *
 * Each language is one line per key, in the order of `shareOverlay.ts`. `shareOverlayDrafts.test.ts` checks every
 * language has exactly one line per key and the same placeholders.
 */
type Words = typeof shareOverlay;
const KEYS = Object.keys(shareOverlay) as (keyof Words)[];

function words(text: string): { [K in keyof Words]: string } {
  const lines = draftLines(text);
  return Object.fromEntries(KEYS.map((key, i) => [key, lines[i] ?? shareOverlay[key]])) as { [K in keyof Words]: string };
}

/** The raw lines of each language, for the tests. */
export const SHARE_OVERLAY_DRAFT_TEXT: Record<DraftLanguage, string> = {
  fr: `
Aimanter
Aimanter au centre, aux tiers, aux bords sûrs et à l'autre calque. Maintenez Alt en glissant pour placer librement.
Centre
Tiers
Bord sûr
Autre calque
Aimanté : {lines}
Aligner
Gauche
Centre
Droite
Haut
Milieu
Bas
Aligner : {where}
Texte
Filigrane
{part} choisi : les flèches le déplacent, Échap le relâche
Glissez le texte ou le filigrane (T ou W en choisit un, les flèches le déplacent). Entrée pour écrire sur le texte. Ctrl+C et Ctrl+V pour copier et coller.
Copier
Coller
Copier le texte et le filigrane de ce format (Ctrl+C)
Coller le texte et le filigrane copiés sur « Appliquer à » (Ctrl+V sur un format colle sur ce format)
Texte et filigrane copiés
Collé. Annuler le retire.
Copiez d'abord le texte et le filigrane d'un format
Écrire sur la photo
Écrivez directement sur le texte de la photo. Entrée valide, Maj+Entrée ajoute une ligne, Échap annule.
Texte sur {name}
Les mots tapés remplacent les détails de la photo, sur cette photo seulement
Répéter sur la photo
Rangées décalées sur toute la photo ; ne se déplace pas
Deuxième ligne
Retirer le fond uni
Fond retiré
Aucun fond uni trouvé
Utilisez un fichier PNG, SVG ou JPEG.
`,
  de: `
Einrasten
Rastet an Mitte, Dritteln, sicheren Rändern und der anderen Ebene ein. Beim Ziehen Alt halten, um frei zu platzieren.
Mitte
Drittel
Sicherer Rand
Andere Ebene
Eingerastet: {lines}
Ausrichten
Links
Mitte
Rechts
Oben
Mitte
Unten
Ausrichten: {where}
Text
Wasserzeichen
{part} gewählt: Pfeiltasten verschieben, Esc lässt los
Text oder Wasserzeichen ziehen (T oder W wählt eines, Pfeiltasten verschieben). Eingabe überschreibt den Text. Strg+C und Strg+V kopieren und einfügen.
Kopieren
Einfügen
Text und Wasserzeichen dieses Formats kopieren (Strg+C)
Kopierten Text und Wasserzeichen in „Anwenden auf“ einfügen (Strg+V auf einem Format fügt dort ein)
Text und Wasserzeichen kopiert
Eingefügt. Rückgängig nimmt es zurück.
Zuerst Text und Wasserzeichen eines Formats kopieren
Auf Foto schreiben
Direkt über den Text auf dem Foto schreiben. Eingabe übernimmt, Umschalt+Eingabe neue Zeile, Esc bricht ab.
Text auf {name}
Getippte Wörter ersetzen die Fotodetails, nur auf diesem Foto
Über das Foto wiederholen
Versetzte Reihen über das ganze Foto; nicht verschiebbar
Zweite Zeile
Einfarbigen Hintergrund entfernen
Hintergrund entfernt
Kein einfarbiger Hintergrund gefunden
Bitte eine PNG-, SVG- oder JPEG-Datei verwenden.
`,
  es: `
Ajustar
Ajusta al centro, a los tercios, a los bordes seguros y a la otra capa. Mantén Alt al arrastrar para colocar libremente.
Centro
Tercio
Borde seguro
Otra capa
Ajustado: {lines}
Alinear
Izquierda
Centro
Derecha
Arriba
Medio
Abajo
Alinear: {where}
Texto
Marca de agua
{part} elegido: las flechas lo mueven, Esc lo suelta
Arrastra el texto o la marca de agua (T o W elige uno, las flechas lo mueven). Intro escribe sobre el texto. Ctrl+C y Ctrl+V copian y pegan.
Copiar
Pegar
Copiar el texto y la marca de agua de este formato (Ctrl+C)
Pegar el texto y la marca de agua copiados en «Aplicar a» (Ctrl+V en un formato pega en ese formato)
Texto y marca de agua copiados
Pegado. Deshacer lo quita.
Copia primero el texto y la marca de agua de un formato
Escribir en la foto
Escribe directamente sobre el texto de la foto. Intro lo guarda, Mayús+Intro añade una línea, Esc cancela.
Texto en {name}
Las palabras escritas sustituyen los datos de la foto, solo en esta foto
Repetir por la foto
Filas escalonadas por toda la foto; no se arrastra
Segunda línea
Quitar fondo liso
Fondo quitado
No se encontró un fondo liso
Usa un archivo PNG, SVG o JPEG.
`,
  it: `
Aggancia
Aggancia al centro, ai terzi, ai bordi sicuri e all'altro livello. Tieni premuto Alt mentre trascini per posizionare liberamente.
Centro
Terzo
Bordo sicuro
Altro livello
Agganciato: {lines}
Allinea
Sinistra
Centro
Destra
In alto
In mezzo
In basso
Allinea: {where}
Testo
Filigrana
{part} scelto: le frecce lo spostano, Esc lo rilascia
Trascina il testo o la filigrana (T o W ne sceglie uno, le frecce lo spostano). Invio scrive sopra il testo. Ctrl+C e Ctrl+V copiano e incollano.
Copia
Incolla
Copia testo e filigrana di questo formato (Ctrl+C)
Incolla testo e filigrana copiati su «Applica a» (Ctrl+V su un formato incolla su quel formato)
Testo e filigrana copiati
Incollato. Annulla lo toglie.
Copia prima testo e filigrana di un formato
Scrivi sulla foto
Scrivi direttamente sopra il testo della foto. Invio conferma, Maiusc+Invio aggiunge una riga, Esc annulla.
Testo su {name}
Le parole scritte sostituiscono i dati della foto, solo su questa foto
Ripeti sulla foto
File sfalsate su tutta la foto; non si trascina
Seconda riga
Rimuovi sfondo uniforme
Sfondo rimosso
Nessuno sfondo uniforme trovato
Usa un file PNG, SVG o JPEG.
`,
  nl: `
Uitlijnen
Lijnt uit op het midden, de derden, de veilige randen en de andere laag. Houd Alt ingedrukt tijdens het slepen om vrij te plaatsen.
Midden
Derde
Veilige rand
Andere laag
Uitgelijnd: {lines}
Uitlijnen
Links
Midden
Rechts
Boven
Midden
Onder
Uitlijnen: {where}
Tekst
Watermerk
{part} gekozen: pijltjes verplaatsen het, Esc laat los
Sleep de tekst of het watermerk (T of W kiest er een, pijltjes verplaatsen het). Enter typt over de tekst. Ctrl+C en Ctrl+V kopiëren en plakken.
Kopiëren
Plakken
Tekst en watermerk van deze vorm kopiëren (Ctrl+C)
Gekopieerde tekst en watermerk plakken op 'Toepassen op' (Ctrl+V op een vorm plakt op die vorm)
Tekst en watermerk gekopieerd
Geplakt. Ongedaan maken haalt het weg.
Kopieer eerst de tekst en het watermerk van een vorm
Typ op foto
Typ direct over de tekst op de foto. Enter bewaart, Shift+Enter voegt een regel toe, Esc annuleert.
Tekst op {name}
Getypte woorden vervangen de fotogegevens, alleen op deze foto
Herhalen over foto
Verspringende rijen over de hele foto; niet te slepen
Tweede regel
Effen achtergrond weghalen
Achtergrond weggehaald
Geen effen achtergrond gevonden
Gebruik een PNG-, SVG- of JPEG-bestand.
`,
  pt: `
Encaixar
Encaixa no centro, nos terços, nas margens seguras e na outra camada. Mantenha Alt ao arrastar para colocar livremente.
Centro
Terço
Margem segura
Outra camada
Encaixado: {lines}
Alinhar
Esquerda
Centro
Direita
Cima
Meio
Baixo
Alinhar: {where}
Texto
Marca de água
{part} escolhido: as setas movem-no, Esc larga-o
Arraste o texto ou a marca de água (T ou W escolhe um, as setas movem-no). Enter escreve sobre o texto. Ctrl+C e Ctrl+V copiam e colam.
Copiar
Colar
Copiar o texto e a marca de água deste formato (Ctrl+C)
Colar o texto e a marca de água copiados em «Aplicar a» (Ctrl+V num formato cola nesse formato)
Texto e marca de água copiados
Colado. Anular retira-o.
Copie primeiro o texto e a marca de água de um formato
Escrever na foto
Escreva diretamente sobre o texto da foto. Enter guarda, Shift+Enter acrescenta uma linha, Esc cancela.
Texto em {name}
As palavras escritas substituem os dados da foto, só nesta foto
Repetir pela foto
Filas desencontradas por toda a foto; não se arrasta
Segunda linha
Remover fundo liso
Fundo removido
Nenhum fundo liso encontrado
Use um ficheiro PNG, SVG ou JPEG.
`,
  da: `
Fastgør
Fastgør til midten, tredjedelene, de sikre kanter og det andet lag. Hold Alt nede, mens du trækker, for at placere frit.
Midte
Tredjedel
Sikker kant
Andet lag
Fastgjort: {lines}
Juster
Venstre
Midte
Højre
Top
Midt
Bund
Juster: {where}
Tekst
Vandmærke
{part} valgt: pilene flytter det, Esc slipper
Træk teksten eller vandmærket (T eller W vælger et, pilene flytter det). Enter skriver over teksten. Ctrl+C og Ctrl+V kopierer og indsætter.
Kopiér
Indsæt
Kopiér formatets tekst og vandmærke (Ctrl+C)
Indsæt den kopierede tekst og vandmærket på "Anvend på" (Ctrl+V på et format indsætter der)
Tekst og vandmærke kopieret
Indsat. Fortryd fjerner det.
Kopiér først et formats tekst og vandmærke
Skriv på foto
Skriv direkte over teksten på fotoet. Enter gemmer, Shift+Enter tilføjer en linje, Esc annullerer.
Tekst på {name}
Skrevne ord erstatter fotoets oplysninger, kun på dette foto
Gentag over fotoet
Forskudte rækker over hele fotoet; kan ikke trækkes
Anden linje
Fjern ensfarvet baggrund
Baggrund fjernet
Ingen ensfarvet baggrund fundet
Brug en PNG-, SVG- eller JPEG-fil.
`,
  sv: `
Fäst
Fäster mot mitten, tredjedelarna, de säkra kanterna och det andra lagret. Håll Alt medan du drar för att placera fritt.
Mitt
Tredjedel
Säker kant
Annat lager
Fäst: {lines}
Justera
Vänster
Mitt
Höger
Överst
Mitten
Nederst
Justera: {where}
Text
Vattenstämpel
{part} vald: pilarna flyttar den, Esc släpper
Dra texten eller vattenstämpeln (T eller W väljer en, pilarna flyttar den). Enter skriver över texten. Ctrl+C och Ctrl+V kopierar och klistrar in.
Kopiera
Klistra in
Kopiera formatets text och vattenstämpel (Ctrl+C)
Klistra in kopierad text och vattenstämpel på "Använd på" (Ctrl+V på ett format klistrar in där)
Text och vattenstämpel kopierade
Inklistrat. Ångra tar bort det.
Kopiera först ett formats text och vattenstämpel
Skriv på fotot
Skriv direkt över texten på fotot. Enter sparar, Skift+Enter lägger till en rad, Esc avbryter.
Text på {name}
Skrivna ord ersätter fotots uppgifter, bara på det här fotot
Upprepa över fotot
Förskjutna rader över hela fotot; går inte att dra
Andra raden
Ta bort enfärgad bakgrund
Bakgrunden borttagen
Ingen enfärgad bakgrund hittades
Använd en PNG-, SVG- eller JPEG-fil.
`,
  nb: `
Fest
Fester til midten, tredjedelene, de trygge kantene og det andre laget. Hold Alt mens du drar for å plassere fritt.
Midt
Tredjedel
Trygg kant
Annet lag
Festet: {lines}
Juster
Venstre
Midt
Høyre
Topp
Midten
Bunn
Juster: {where}
Tekst
Vannmerke
{part} valgt: pilene flytter det, Esc slipper
Dra teksten eller vannmerket (T eller W velger ett, pilene flytter det). Enter skriver over teksten. Ctrl+C og Ctrl+V kopierer og limer inn.
Kopier
Lim inn
Kopier formatets tekst og vannmerke (Ctrl+C)
Lim inn kopiert tekst og vannmerke på «Bruk på» (Ctrl+V på et format limer inn der)
Tekst og vannmerke kopiert
Limt inn. Angre tar det bort.
Kopier først et formats tekst og vannmerke
Skriv på bildet
Skriv rett over teksten på bildet. Enter lagrer, Shift+Enter legger til en linje, Esc avbryter.
Tekst på {name}
Skrevne ord erstatter bildets opplysninger, bare på dette bildet
Gjenta over bildet
Forskjøvne rader over hele bildet; kan ikke dras
Andre linje
Fjern ensfarget bakgrunn
Bakgrunn fjernet
Fant ingen ensfarget bakgrunn
Bruk en PNG-, SVG- eller JPEG-fil.
`,
  fi: `
Kohdista
Kohdistaa keskelle, kolmanneksiin, turvareunoihin ja toiseen tasoon. Pidä Alt pohjassa vetäessä, niin voit sijoittaa vapaasti.
Keskikohta
Kolmannes
Turvareuna
Toinen taso
Kohdistettu: {lines}
Tasaa
Vasen
Keskelle
Oikea
Ylös
Keskelle pystysuunnassa
Alas
Tasaa: {where}
Teksti
Vesileima
{part} valittu: nuolet siirtävät, Esc vapauttaa
Vedä tekstiä tai vesileimaa (T tai W valitsee, nuolet siirtävät). Enter kirjoittaa tekstin päälle. Ctrl+C ja Ctrl+V kopioivat ja liittävät.
Kopioi
Liitä
Kopioi tämän muodon teksti ja vesileima (Ctrl+C)
Liitä kopioitu teksti ja vesileima kohteeseen ”Käytä” (Ctrl+V muodon päällä liittää siihen)
Teksti ja vesileima kopioitu
Liitetty. Kumoa poistaa sen.
Kopioi ensin muodon teksti ja vesileima
Kirjoita kuvaan
Kirjoita suoraan kuvan tekstin päälle. Enter tallentaa, Vaihto+Enter lisää rivin, Esc peruu.
Teksti: {name}
Kirjoitetut sanat korvaavat kuvan tiedot vain tässä kuvassa
Toista koko kuvaan
Porrastetut rivit koko kuvan yli; ei vedettävissä
Toinen rivi
Poista yksivärinen tausta
Tausta poistettu
Yksiväristä taustaa ei löytynyt
Käytä PNG-, SVG- tai JPEG-tiedostoa.
`,
  is: `
Grípa
Grípur í miðju, þriðjunga, örugga jaðra og hitt lagið. Haltu Alt inni meðan þú dregur til að setja frjálst.
Miðja
Þriðjungur
Öruggur jaðar
Annað lag
Gripið: {lines}
Jafna
Vinstri
Miðja
Hægri
Efst
Í miðju
Neðst
Jafna: {where}
Texti
Vatnsmerki
{part} valið: örvar færa það, Esc sleppir
Dragðu textann eða vatnsmerkið (T eða W velur, örvar færa). Enter skrifar yfir textann. Ctrl+C og Ctrl+V afrita og líma.
Afrita
Líma
Afrita texta og vatnsmerki þessa sniðs (Ctrl+C)
Líma afritaðan texta og vatnsmerki á „Nota á“ (Ctrl+V á sniði límir þar)
Texti og vatnsmerki afrituð
Límt. Afturkalla fjarlægir það.
Afritaðu fyrst texta og vatnsmerki sniðs
Skrifa á mynd
Skrifaðu beint yfir textann á myndinni. Enter vistar, Shift+Enter bætir við línu, Esc hættir við.
Texti á {name}
Innslegin orð koma í stað upplýsinga myndarinnar, aðeins á þessari mynd
Endurtaka yfir mynd
Hliðraðar raðir yfir alla myndina; ekki hægt að draga
Önnur lína
Fjarlægja einlitan bakgrunn
Bakgrunnur fjarlægður
Enginn einlitur bakgrunnur fannst
Notaðu PNG-, SVG- eða JPEG-skrá.
`,
  cy: `
Snapio
Snapio i'r canol, y traeanau, yr ymylon diogel a'r troshaen arall. Daliwch Alt wrth lusgo i osod yn rhydd.
Canol
Traean
Ymyl ddiogel
Troshaen arall
Wedi snapio: {lines}
Alinio
Chwith
Canol
De
Brig
Canol fertigol
Gwaelod
Alinio: {where}
Testun
Dyfrnod
{part} wedi'i ddewis: saethau'n ei symud, Esc yn ei ollwng
Llusgwch y testun neu'r dyfrnod (T neu W yn dewis un, saethau'n symud). Enter yn teipio dros y testun. Ctrl+C a Ctrl+V yn copïo a gludo.
Copïo
Gludo
Copïo testun a dyfrnod y siâp hwn (Ctrl+C)
Gludo'r testun a'r dyfrnod a gopïwyd ar "Rhoi ar" (Ctrl+V ar siâp yn gludo ar y siâp hwnnw)
Testun a dyfrnod wedi'u copïo
Wedi gludo. Mae Dadwneud yn ei dynnu'n ôl.
Copïwch destun a dyfrnod siâp yn gyntaf
Teipio ar y llun
Teipiwch yn syth dros y testun ar y llun. Enter yn ei gadw, Shift+Enter yn ychwanegu llinell, Esc yn canslo.
Testun ar {name}
Mae geiriau a deipiwyd yn disodli manylion y llun, ar y llun hwn yn unig
Ailadrodd dros y llun
Rhesi igam-ogam dros y llun cyfan; dim llusgo
Ail linell
Tynnu cefndir plaen
Cefndir wedi'i dynnu
Dim cefndir plaen wedi'i ganfod
Defnyddiwch ffeil PNG, SVG neu JPEG.
`,
  ga: `
Snapáil
Snapáil chuig an lár, na trianta, na himill shábháilte agus an forleagan eile. Coinnigh Alt agus tú ag tarraingt chun é a chur go saor.
Lár
Trian
Imeall sábháilte
Forleagan eile
Snapáilte: {lines}
Ailínigh
Clé
Lár
Deis
Barr
Láir ingearach
Bun
Ailínigh: {where}
Téacs
Comhartha uisce
{part} roghnaithe: bogann na saigheada é, scaoileann Esc é
Tarraing an téacs nó an comhartha uisce (roghnaíonn T nó W ceann, bogann saigheada é). Clóscríobhann Enter thar an téacs. Cóipeálann agus greamaíonn Ctrl+C agus Ctrl+V.
Cóipeáil
Greamaigh
Cóipeáil téacs agus comhartha uisce an chrutha seo (Ctrl+C)
Greamaigh an téacs agus an comhartha uisce cóipeáilte ar "Cuir i bhfeidhm ar" (greamaíonn Ctrl+V ar chruth ar an gcruth sin)
Téacs agus comhartha uisce cóipeáilte
Greamaithe. Baineann Cealaigh é.
Cóipeáil téacs agus comhartha uisce cruth ar dtús
Clóscríobh ar an ngrianghraf
Clóscríobh díreach thar an téacs ar an ngrianghraf. Coinníonn Enter é, cuireann Shift+Enter líne leis, cealaíonn Esc.
Téacs ar {name}
Cuireann focail chlóscríofa in ionad sonraí an ghrianghraif, ar an ngrianghraf seo amháin
Athdhéan thar an ngrianghraf
Sraitheanna stuacacha thar an ngrianghraf ar fad; ní tharraingítear é
Dara líne
Bain cúlra aonair
Cúlra bainte
Níor aimsíodh cúlra aonair
Úsáid comhad PNG, SVG nó JPEG.
`,
  gd: `
Snap
Snap ris a' mheadhan, na trian, na h-oirean sàbhailte agus an tar-chòmhdach eile. Cùm Alt fhad 's a shlaodas tu airson a chur gu saor.
Meadhan
Trian
Oir shàbhailte
Tar-chòmhdach eile
Air snap: {lines}
Co-thaobhaich
Clì
Meadhan
Deas
Mullach
Meadhan inghearach
Bonn
Co-thaobhaich: {where}
Teacsa
Comharra-uisge
{part} air a thaghadh: gluaisidh saighdean e, leigidh Esc às e
Slaod an teacsa no an comharra-uisge (taghaidh T no W fear, gluaisidh saighdean e). Sgrìobhaidh Enter thairis air an teacsa. Dèanaidh Ctrl+C agus Ctrl+V lethbhreac is cuiridh iad ann.
Dèan lethbhreac
Cuir ann
Dèan lethbhreac de theacsa is comharra-uisge a' chruth seo (Ctrl+C)
Cuir an teacsa is an comharra-uisge air "Cuir an sàs air" (cuiridh Ctrl+V air cruth air a' chruth sin e)
Lethbhreac den teacsa is den chomharra-uisge
Air a chur ann. Bheir Neo-dhèan air falbh e.
Dèan lethbhreac de theacsa is comharra-uisge crutha an toiseach
Sgrìobh air an dealbh
Sgrìobh dìreach thairis air an teacsa air an dealbh. Glèidhidh Enter e, cuiridh Shift+Enter loidhne ris, sguiridh Esc dheth.
Teacsa air {name}
Thèid faclan sgrìobhte an àite fiosrachadh an deilbh, air an dealbh seo a-mhàin
Ath-dhèan thar an deilbh
Sreathan claon thar an deilbh air fad; gun slaodadh
Dàrna loidhne
Thoir air falbh cùl-raon plèan
Cùl-raon air a thoirt air falbh
Cha deach cùl-raon plèan a lorg
Cleachd faidhle PNG, SVG no JPEG.
`,
};

export const shareOverlayDrafts: FragmentDrafts<Words> = Object.fromEntries(
  (Object.keys(SHARE_OVERLAY_DRAFT_TEXT) as DraftLanguage[]).map((code) => [code, words(SHARE_OVERLAY_DRAFT_TEXT[code])]),
) as FragmentDrafts<Words>;
