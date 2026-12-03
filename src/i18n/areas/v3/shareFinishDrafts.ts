import type { DraftLanguage, FragmentDrafts } from './source';
import { shareFinish } from './shareFinish';

/**
 * Drafts of the Share round 2 words (`shareFinish.ts`) in every full language. DRAFT: written for meaning without a
 * native speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is. Platform names (Instagram,
 * TikTok...) and their own format names (Reel, Shorts, Pin) stay as the platforms write them.
 *
 * Each language is one line per key, in the order of `shareFinish.ts`. `shareFinishDrafts.test.ts` checks every
 * language has exactly one line per key and the same placeholders.
 */
type Words = typeof shareFinish;
const KEYS = Object.keys(shareFinish) as (keyof Words)[];

export function draftLines(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
}

function words(text: string): { [K in keyof Words]: string } {
  const lines = draftLines(text);
  return Object.fromEntries(KEYS.map((key, i) => [key, lines[i] ?? shareFinish[key]])) as { [K in keyof Words]: string };
}

/** The raw lines of each language, for the tests. */
export const SHARE_FINISH_DRAFT_TEXT: Record<DraftLanguage, string> = {
  fr: `
Texte sur la photo
Désactivé : rien n'est écrit sur la photo
Aspect de la ligne {n}
Police
Taille
Graisse
Normal
Moyen
Demi-gras
Gras
Couleur du texte
Auto
Majuscules
Aligner
Gauche
Centre
Droite
Fond derrière le texte
Couleur du fond
Opacité du fond
Marge
Coins
Placé à la main
Glissez le texte ou la marque sur la photo · s'aligne sur 9 points
Bibliothèque
Ajouter une image
Ajouter une signature
Enregistrer
Retirer {name}
Encre
Claire
Foncée
Auto
Police
Gardé dans ce navigateur uniquement
Bibliothèque pleine : retirez-en une d'abord
Couleur
Couleur de la bordure
Zoomer sur {name}
Dézoomer sur {name}
Pincez, Ctrl+molette ou + − pour zoomer · double-clic pour réinitialiser
Général
Portrait
Carré
Paysage
Story
Reel
Shorts
Vidéo
Épingle
Statut
Publication
{platform} {use} {ratio}
Tirage {size}
Les tirages utilisent les pixels de la photo : jamais agrandis.
Panneau {n}
Texte du panneau {n}
Réinitialiser le panneau {n}
Avancer le panneau {n}
Reculer le panneau {n}
Glissez un panneau pour recadrer · pincez ou + − pour zoomer
Glissez la bande pour la faire défiler
Texte des panneaux
Enregistrement de {count} fichiers dans Tâches, avant les retouches.
Les photos pas encore retouchées le sont d'abord.
Imprimer
Papier
Préparation de l’image à imprimer, comme pour l’export.
L’image à imprimer n’a pas pu être préparée
Imprimé en {width} × {height} cm, {ppi} ppp
Sous 200 ppp, les fins détails peuvent paraître flous de près.
Déplacer {name}
Ranger le tableau
`,
  de: `
Text auf dem Foto
Aus: nichts wird auf das Foto geschrieben
Aussehen von Zeile {n}
Schrift
Größe
Stärke
Normal
Mittel
Halbfett
Fett
Textfarbe
Auto
Großbuchstaben
Ausrichten
Links
Mitte
Rechts
Kasten hinter dem Text
Kastenfarbe
Kastendeckkraft
Innenabstand
Ecken
Von Hand platziert
Text oder Zeichen auf dem Foto ziehen · rastet an 9 Punkten ein
Bibliothek
Bild hinzufügen
Signatur hinzufügen
Speichern
{name} entfernen
Farbe der Marke
Hell
Dunkel
Auto
Schrift
Nur in diesem Browser gespeichert
Bibliothek voll: zuerst eins entfernen
Farbe
Rahmenfarbe
In {name} vergrößern
In {name} verkleinern
Zum Zoomen zwei Finger, Strg+Scrollen oder + − · Doppelklick setzt zurück
Allgemein
Hochformat
Quadrat
Querformat
Story
Reel
Shorts
Video
Pin
Status
Beitrag
{platform} {use} {ratio}
Druck {size}
Drucke nutzen die eigenen Pixel des Fotos: nie vergrößert.
Feld {n}
Text auf Feld {n}
Feld {n} zurücksetzen
Feld {n} nach vorn
Feld {n} nach hinten
Feld ziehen zum Zuschneiden · zwei Finger oder + − zum Zoomen
Streifen ziehen, um ihn zu verschieben
Text der Felder
{count} Dateien werden in Aufgaben gespeichert, vor dem Bearbeiten.
Noch nicht bearbeitete Fotos werden zuerst bearbeitet.
Drucken
Papier
Das Druckbild wird wie beim Export erstellt.
Das Druckbild konnte nicht erstellt werden
Druck in {width} × {height} cm, {ppi} ppi
Unter 200 ppi können feine Details aus der Nähe weich wirken.
{name} verschieben
Fläche aufräumen
`,
  es: `
Texto en la foto
Desactivado: no se escribe nada en la foto
Aspecto de la fila {n}
Fuente
Tamaño
Grosor
Normal
Medio
Seminegrita
Negrita
Color del texto
Auto
Mayúsculas
Alinear
Izquierda
Centro
Derecha
Fondo tras el texto
Color del fondo
Opacidad del fondo
Margen
Esquinas
Colocado a mano
Arrastra el texto o la marca en la foto · se ajusta a 9 puntos
Biblioteca
Añadir imagen
Añadir firma
Guardar
Quitar {name}
Tinta
Clara
Oscura
Auto
Fuente
Guardado solo en este navegador
Biblioteca llena: quita una primero
Color
Color del borde
Acercar en {name}
Alejar en {name}
Pellizca, Ctrl+rueda o + − para hacer zoom · doble clic restablece
General
Vertical
Cuadrado
Horizontal
Historia
Reel
Shorts
Vídeo
Pin
Estado
Publicación
{platform} {use} {ratio}
Impresión {size}
Las impresiones usan los píxeles de la foto: nunca se amplían.
Panel {n}
Texto del panel {n}
Restablecer el panel {n}
Adelantar el panel {n}
Atrasar el panel {n}
Arrastra un panel para reencuadrar · pellizca o + − para hacer zoom
Arrastra la tira para deslizarla
Texto de los paneles
Guardando {count} archivos en Tareas, antes de editar.
Las fotos aún sin editar se editan primero.
Imprimir
Papel
Preparando la imagen de impresión igual que en la exportación.
No se pudo preparar la imagen de impresión
Se imprime a {width} × {height} cm, {ppi} ppp
Por debajo de 200 ppp, los detalles finos pueden verse suaves de cerca.
Mover {name}
Ordenar el tablero
`,
  nl: `
Tekst op foto
Uit: er wordt niets op de foto geschreven
Uiterlijk van rij {n}
Lettertype
Grootte
Dikte
Normaal
Medium
Halfvet
Vet
Tekstkleur
Auto
Hoofdletters
Uitlijnen
Links
Midden
Rechts
Vlak achter tekst
Kleur van vlak
Dekking van vlak
Marge
Hoeken
Met de hand geplaatst
Sleep tekst of merk op de foto · klikt vast op 9 punten
Bibliotheek
Afbeelding toevoegen
Handtekening toevoegen
Opslaan
{name} verwijderen
Inkt
Licht
Donker
Auto
Lettertype
Alleen in deze browser bewaard
Bibliotheek vol: verwijder er eerst een
Kleur
Randkleur
Inzoomen op {name}
Uitzoomen op {name}
Knijpen, Ctrl+scrollen of + − om te zoomen · dubbelklik herstelt
Algemeen
Staand
Vierkant
Liggend
Story
Reel
Shorts
Video
Pin
Status
Bericht
{platform} {use} {ratio}
Afdruk {size}
Afdrukken gebruiken de eigen pixels van de foto: nooit vergroot.
Paneel {n}
Tekst op paneel {n}
Paneel {n} herstellen
Paneel {n} naar voren
Paneel {n} naar achteren
Sleep een paneel om bij te snijden · knijp of + − om te zoomen
Sleep de strook om te schuiven
Tekst op panelen
{count} bestanden worden opgeslagen in Taken, vóór het bewerken.
Foto's die nog niet bewerkt zijn, worden eerst bewerkt.
Afdrukken
Papier
De afdrukafbeelding wordt gemaakt zoals bij exporteren.
De afdrukafbeelding kon niet worden gemaakt
Afdruk op {width} × {height} cm, {ppi} ppi
Onder 200 ppi kunnen fijne details van dichtbij zacht ogen.
{name} verplaatsen
Bord opruimen
`,
  it: `
Testo sulla foto
Spento: nulla viene scritto sulla foto
Aspetto della riga {n}
Carattere
Dimensione
Peso
Normale
Medio
Semigrassetto
Grassetto
Colore del testo
Auto
Maiuscole
Allinea
Sinistra
Centro
Destra
Riquadro dietro il testo
Colore del riquadro
Opacità del riquadro
Margine
Angoli
Posizionato a mano
Trascina testo o marchio sulla foto · si aggancia a 9 punti
Libreria
Aggiungi immagine
Aggiungi firma
Salva
Rimuovi {name}
Inchiostro
Chiaro
Scuro
Auto
Carattere
Conservato solo in questo browser
Libreria piena: rimuovine uno prima
Colore
Colore del bordo
Ingrandisci in {name}
Riduci in {name}
Pizzica, Ctrl+rotella o + − per lo zoom · doppio clic ripristina
Generale
Verticale
Quadrato
Orizzontale
Storia
Reel
Shorts
Video
Pin
Stato
Post
{platform} {use} {ratio}
Stampa {size}
Le stampe usano i pixel della foto: mai ingranditi.
Pannello {n}
Testo del pannello {n}
Ripristina il pannello {n}
Sposta prima il pannello {n}
Sposta dopo il pannello {n}
Trascina un pannello per reinquadrare · pizzica o + − per lo zoom
Trascina la striscia per farla scorrere
Testo dei pannelli
Salvataggio di {count} file in Attività, prima delle modifiche.
Le foto non ancora modificate vengono modificate prima.
Stampa
Carta
Preparazione dell’immagine di stampa come per l’esportazione.
Impossibile preparare l’immagine di stampa
Stampa a {width} × {height} cm, {ppi} ppi
Sotto i 200 ppi i dettagli fini possono sembrare morbidi da vicino.
Sposta {name}
Riordina il pannello
`,
  pt: `
Texto na foto
Desligado: nada é escrito na foto
Aspeto da linha {n}
Tipo de letra
Tamanho
Espessura
Normal
Médio
Seminegrito
Negrito
Cor do texto
Auto
Maiúsculas
Alinhar
Esquerda
Centro
Direita
Caixa atrás do texto
Cor da caixa
Opacidade da caixa
Margem
Cantos
Colocado à mão
Arraste o texto ou a marca na foto · encaixa em 9 pontos
Biblioteca
Adicionar imagem
Adicionar assinatura
Guardar
Remover {name}
Tinta
Clara
Escura
Auto
Tipo de letra
Guardado só neste navegador
Biblioteca cheia: remova uma primeiro
Cor
Cor do contorno
Aproximar em {name}
Afastar em {name}
Aperte, Ctrl+roda ou + − para zoom · duplo clique repõe
Geral
Vertical
Quadrado
Horizontal
Story
Reel
Shorts
Vídeo
Pin
Estado
Publicação
{platform} {use} {ratio}
Impressão {size}
As impressões usam os píxeis da foto: nunca ampliados.
Painel {n}
Texto do painel {n}
Repor o painel {n}
Mover o painel {n} para antes
Mover o painel {n} para depois
Arraste um painel para reenquadrar · aperte ou + − para zoom
Arraste a faixa para a deslizar
Texto dos painéis
A guardar {count} ficheiros em Tarefas, antes da edição.
As fotos ainda não editadas são editadas primeiro.
Imprimir
Papel
A preparar a imagem de impressão como na exportação.
Não foi possível preparar a imagem de impressão
Imprime a {width} × {height} cm, {ppi} ppp
Abaixo de 200 ppp, os detalhes finos podem parecer suaves de perto.
Mover {name}
Arrumar o quadro
`,
  da: `
Tekst på foto
Fra: der skrives intet på fotoet
Udseende for række {n}
Skrifttype
Størrelse
Vægt
Normal
Medium
Halvfed
Fed
Tekstfarve
Auto
Versaler
Juster
Venstre
Midte
Højre
Felt bag teksten
Feltets farve
Feltets dækkevne
Luft
Hjørner
Placeret i hånden
Træk tekst eller mærke på fotoet · fastgøres til 9 punkter
Bibliotek
Tilføj billede
Tilføj signatur
Gem
Fjern {name}
Blæk
Lys
Mørk
Auto
Skrifttype
Kun gemt i denne browser
Biblioteket er fuldt: fjern et først
Farve
Kantfarve
Zoom ind på {name}
Zoom ud på {name}
Knib, Ctrl+rul eller + − for at zoome · dobbeltklik nulstiller
Generelt
Stående
Kvadrat
Liggende
Story
Reel
Shorts
Video
Pin
Status
Opslag
{platform} {use} {ratio}
Print {size}
Prints bruger fotoets egne pixels: aldrig forstørret.
Panel {n}
Tekst på panel {n}
Nulstil panel {n}
Flyt panel {n} frem
Flyt panel {n} tilbage
Træk et panel for at beskære · knib eller + − for at zoome
Træk strimlen for at skubbe den
Tekst på panelerne
Gemmer {count} filer i Opgaver, før redigering.
Fotos, der ikke er redigeret endnu, redigeres først.
Udskriv
Papir
Udskriftsbilledet laves på samme måde som ved eksport.
Udskriftsbilledet kunne ikke laves
Udskrives i {width} × {height} cm, {ppi} ppi
Under 200 ppi kan fine detaljer se bløde ud tæt på.
Flyt {name}
Ryd op på tavlen
`,
  sv: `
Text på fotot
Av: inget skrivs på fotot
Utseende för rad {n}
Typsnitt
Storlek
Vikt
Normal
Medium
Halvfet
Fet
Textfärg
Auto
Versaler
Justera
Vänster
Mitten
Höger
Ruta bakom texten
Rutans färg
Rutans täckning
Utfyllnad
Hörn
Placerad för hand
Dra text eller märke på fotot · fäster vid 9 punkter
Bibliotek
Lägg till bild
Lägg till signatur
Spara
Ta bort {name}
Bläck
Ljus
Mörk
Auto
Typsnitt
Sparas bara i den här webbläsaren
Biblioteket är fullt: ta bort ett först
Färg
Kantfärg
Zooma in i {name}
Zooma ut i {name}
Nyp, Ctrl+scrolla eller + − för att zooma · dubbelklick återställer
Allmänt
Stående
Kvadrat
Liggande
Story
Reel
Shorts
Video
Pin
Status
Inlägg
{platform} {use} {ratio}
Utskrift {size}
Utskrifter använder fotots egna pixlar: aldrig förstorade.
Panel {n}
Text på panel {n}
Återställ panel {n}
Flytta panel {n} tidigare
Flytta panel {n} senare
Dra en panel för att beskära · nyp eller + − för att zooma
Dra remsan för att skjuta den
Text på panelerna
Sparar {count} filer i Jobb, före redigering.
Foton som inte redigerats än redigeras först.
Skriv ut
Papper
Utskriftsbilden görs på samma sätt som vid export.
Utskriftsbilden kunde inte göras
Skrivs ut i {width} × {height} cm, {ppi} ppi
Under 200 ppi kan fina detaljer se mjuka ut på nära håll.
Flytta {name}
Ordna arbetsytan
`,
  nb: `
Tekst på bildet
Av: ingenting skrives på bildet
Utseende for rad {n}
Skrifttype
Størrelse
Vekt
Normal
Medium
Halvfet
Fet
Tekstfarge
Auto
Store bokstaver
Juster
Venstre
Midten
Høyre
Felt bak teksten
Feltets farge
Feltets dekkevne
Luft
Hjørner
Plassert for hånd
Dra tekst eller merke på bildet · fester seg til 9 punkter
Bibliotek
Legg til bilde
Legg til signatur
Lagre
Fjern {name}
Blekk
Lys
Mørk
Auto
Skrifttype
Lagres bare i denne nettleseren
Biblioteket er fullt: fjern ett først
Farge
Kantfarge
Zoom inn på {name}
Zoom ut på {name}
Knip, Ctrl+rull eller + − for å zoome · dobbeltklikk tilbakestiller
Generelt
Stående
Kvadrat
Liggende
Story
Reel
Shorts
Video
Pin
Status
Innlegg
{platform} {use} {ratio}
Utskrift {size}
Utskrifter bruker bildets egne piksler: aldri forstørret.
Panel {n}
Tekst på panel {n}
Tilbakestill panel {n}
Flytt panel {n} tidligere
Flytt panel {n} senere
Dra et panel for å beskjære · knip eller + − for å zoome
Dra stripen for å skyve den
Tekst på panelene
Lagrer {count} filer i Jobber, før redigering.
Bilder som ikke er redigert ennå, redigeres først.
Skriv ut
Papir
Utskriftsbildet lages på samme måte som ved eksport.
Utskriftsbildet kunne ikke lages
Skrives ut i {width} × {height} cm, {ppi} ppi
Under 200 ppi kan fine detaljer se myke ut på nært hold.
Flytt {name}
Rydd tavlen
`,
  fi: `
Teksti kuvassa
Pois: kuvaan ei kirjoiteta mitään
Rivin {n} ulkoasu
Fontti
Koko
Paksuus
Tavallinen
Keskipaksu
Puolilihava
Lihava
Tekstin väri
Auto
Isot kirjaimet
Tasaus
Vasen
Keskellä
Oikea
Laatikko tekstin takana
Laatikon väri
Laatikon peittävyys
Väli
Kulmat
Sijoitettu käsin
Vedä tekstiä tai merkkiä kuvassa · kiinnittyy 9 pisteeseen
Kirjasto
Lisää kuva
Lisää allekirjoitus
Tallenna
Poista {name}
Muste
Vaalea
Tumma
Auto
Fontti
Säilytetään vain tässä selaimessa
Kirjasto täynnä: poista ensin yksi
Väri
Reunuksen väri
Lähennä kohteessa {name}
Loitonna kohteessa {name}
Nipistä, Ctrl+vieritys tai + − zoomaa · kaksoisnapsautus palauttaa
Yleiset
Pysty
Neliö
Vaaka
Tarina
Reel
Shorts
Video
Pin
Tila
Julkaisu
{platform} {use} {ratio}
Tuloste {size}
Tulosteet käyttävät kuvan omia pikseleitä: ei koskaan suurenneta.
Paneeli {n}
Paneelin {n} teksti
Palauta paneeli {n}
Siirrä paneelia {n} aiemmaksi
Siirrä paneelia {n} myöhemmäksi
Vedä paneelia rajataksesi · nipistä tai + − zoomataksesi
Vedä nauhaa siirtääksesi sitä
Paneelien teksti
Tallennetaan {count} tiedostoa Töihin, ennen muokkausta.
Vielä muokkaamattomat kuvat muokataan ensin.
Tulosta
Paperi
Tulostettava kuva tehdään samalla tavalla kuin viennissä.
Tulostettavaa kuvaa ei voitu tehdä
Tulostuu kokoon {width} × {height} cm, {ppi} ppi
Alle 200 ppi:n tarkkuudella pienet yksityiskohdat voivat näyttää läheltä pehmeiltä.
Siirrä {name}
Siisti taulu
`,
  is: `
Texti á mynd
Slökkt: ekkert er skrifað á myndina
Útlit línu {n}
Letur
Stærð
Þykkt
Venjulegt
Miðlungs
Hálffeitt
Feitt
Litur texta
Sjálfvirkt
Hástafir
Jafna
Vinstri
Miðja
Hægri
Kassi á bak við texta
Litur kassa
Þekja kassa
Spássía
Horn
Sett handvirkt
Dragðu texta eða merki á myndinni · smellur á 9 punkta
Safn
Bæta við mynd
Bæta við undirskrift
Vista
Fjarlægja {name}
Blek
Ljóst
Dökkt
Sjálfvirkt
Letur
Aðeins geymt í þessum vafra
Safnið er fullt: fjarlægðu eitt fyrst
Litur
Litur ramma
Þysja inn á {name}
Þysja út á {name}
Klíptu, Ctrl+skrun eða + − til að þysja · tvísmellur endurstillir
Almennt
Lóðrétt
Ferningur
Lárétt
Saga
Reel
Shorts
Myndband
Pin
Staða
Færsla
{platform} {use} {ratio}
Prentun {size}
Prentanir nota punkta myndarinnar: aldrei stækkaðar.
Spjald {n}
Texti á spjaldi {n}
Endurstilla spjald {n}
Færa spjald {n} framar
Færa spjald {n} aftar
Dragðu spjald til að skera · klíptu eða + − til að þysja
Dragðu ræmuna til að færa hana
Texti á spjöldum
Vista {count} skrár í Verkum, á undan vinnslu.
Myndir sem eru ekki unnar enn eru unnar fyrst.
Prenta
Pappír
Prentmyndin er gerð á sama hátt og við útflutning.
Ekki tókst að gera prentmyndina
Prentast í {width} × {height} cm, {ppi} ppi
Undir 200 ppi geta fín smáatriði virst mjúk í návígi.
Færa {name}
Raða á borði
`,
  cy: `
Testun ar y llun
I ffwrdd: does dim yn cael ei ysgrifennu ar y llun
Golwg rhes {n}
Ffont
Maint
Trwch
Arferol
Canolig
Lled-drwm
Trwm
Lliw'r testun
Awto
Priflythrennau
Alinio
Chwith
Canol
De
Blwch y tu ôl i'r testun
Lliw'r blwch
Didreiddedd y blwch
Bylchau
Corneli
Wedi'i osod â llaw
Llusgwch destun neu farc ar y llun · yn glynu at 9 pwynt
Llyfrgell
Ychwanegu delwedd
Ychwanegu llofnod
Cadw
Tynnu {name}
Inc
Golau
Tywyll
Awto
Ffont
Wedi'i gadw yn y porwr hwn yn unig
Llyfrgell yn llawn: tynnwch un yn gyntaf
Lliw
Lliw'r ffin
Chwyddo i mewn ar {name}
Chwyddo allan ar {name}
Pinsio, Ctrl+sgrolio neu + − i chwyddo · clic dwbl yn ailosod
Cyffredinol
Portread
Sgwâr
Tirlun
Stori
Reel
Shorts
Fideo
Pin
Statws
Neges
{platform} {use} {ratio}
Print {size}
Mae printiau'n defnyddio picseli'r llun ei hun: byth yn cael eu chwyddo.
Panel {n}
Testun ar banel {n}
Ailosod panel {n}
Symud panel {n} yn gynharach
Symud panel {n} yn hwyrach
Llusgwch banel i ail-fframio · pinsio neu + − i chwyddo
Llusgwch y stribed i'w lithro
Testun y paneli
Yn cadw {count} ffeil yn Tasgau, o flaen golygu.
Mae lluniau heb eu golygu eto'n cael eu golygu'n gyntaf.
Argraffu
Papur
Yn gwneud y llun i’w argraffu yn yr un ffordd ag allforio.
Doedd dim modd gwneud y llun i’w argraffu
Yn argraffu ar {width} × {height} cm, {ppi} ppi
O dan 200 ppi, gall manylion mân edrych yn feddal yn agos.
Symud {name}
Tacluso’r bwrdd
`,
  gd: `
Teacsa air an dealbh
Dheth: chan eil dad ga sgrìobhadh air an dealbh
Coltas sreath {n}
Cruth-clò
Meud
Tighead
Àbhaisteach
Meadhanach
Leth-throm
Trom
Dath an teacsa
Fèin-obrachail
Litrichean mòra
Co-thaobhaich
Clì
Meadhan
Deas
Bogsa air cùl an teacsa
Dath a' bhogsa
Trìd-shoilleireachd a' bhogsa
Beàrn
Oiseanan
Air a chur le làimh
Slaod teacsa no comharra air an dealbh · greimichidh e ri 9 puingean
Leabharlann
Cuir dealbh ris
Cuir ainm-sgrìobhte ris
Sàbhail
Thoir air falbh {name}
Dubh
Soilleir
Dorcha
Fèin-obrachail
Cruth-clò
Air a ghleidheadh sa bhrabhsair seo a-mhàin
Tha an leabharlann làn: thoir aon air falbh an toiseach
Dath
Dath na h-oir
Sùm a-steach air {name}
Sùm a-mach air {name}
Teannaich, Ctrl+sgrolaich no + − airson sùmadh · briogadh dùbailte ga ath-shuidheachadh
Coitcheann
Portraid
Ceàrnag
Dreach-tìre
Sgeulachd
Reel
Shorts
Bhidio
Pin
Staid
Post
{platform} {use} {ratio}
Clò-bhualadh {size}
Cleachdaidh clò-bhualaidhean piogsailean an deilbh fhèin: cha tèid am meudachadh idir.
Panail {n}
Teacsa air panail {n}
Ath-shuidhich panail {n}
Gluais panail {n} na bu tràithe
Gluais panail {n} na b' anmoiche
Slaod panail airson ath-fhrèamadh · teannaich no + − airson sùmadh
Slaod an stiall airson a sleamhnachadh
Teacsa nam panailean
A' sàbhaladh {count} faidhlichean ann an Obraichean, ro dheasachadh.
Thèid dealbhan nach deach a dheasachadh fhathast a dheasachadh an toiseach.
Clò-bhuail
Pàipear
A’ dèanamh an deilbh airson clò-bhualadh mar a nithear le às-phortadh.
Cha b’ urrainn an dealbh clò-bhualaidh a dhèanamh
Clò-bhuailidh e aig {width} × {height} cm, {ppi} ppi
Fo 200 ppi, faodaidh mion-fhiosrachadh a bhith bog faisg air làimh.
Gluais {name}
Sgioblaich am bòrd
`,
  ga: `
Téacs ar an ngrianghraf
As: ní scríobhtar aon rud ar an ngrianghraf
Cuma shraith {n}
Cló
Méid
Meáchan
Gnáth
Meánach
Leathtrom
Trom
Dath an téacs
Uathoibríoch
Ceannlitreacha
Ailínigh
Clé
Lár
Deas
Bosca taobh thiar den téacs
Dath an bhosca
Teimhneacht an bhosca
Stuáil
Coirnéil
Curtha de láimh
Tarraing téacs nó marc ar an ngrianghraf · greamaíonn sé de 9 bpointe
Leabharlann
Cuir íomhá leis
Cuir síniú leis
Sábháil
Bain {name}
Dúch
Éadrom
Dorcha
Uathoibríoch
Cló
Coinnithe sa bhrabhsálaí seo amháin
Leabharlann lán: bain ceann ar dtús
Dath
Dath an imill
Zúmáil isteach ar {name}
Zúmáil amach ar {name}
Teannaigh, Ctrl+scrollaigh nó + − chun zúmáil · déchliceáil chun athshocrú
Ginearálta
Portráid
Cearnóg
Tírdhreach
Scéal
Reel
Shorts
Físeán
Pin
Stádas
Postáil
{platform} {use} {ratio}
Priontáil {size}
Úsáideann priontaí picteilíní an ghrianghraif féin: ní mhéadaítear riamh iad.
Painéal {n}
Téacs ar phainéal {n}
Athshocraigh painéal {n}
Bog painéal {n} níos luaithe
Bog painéal {n} níos déanaí
Tarraing painéal chun athfhrámú · teannaigh nó + − chun zúmáil
Tarraing an stiall chun í a shleamhnú
Téacs na bpainéal
Ag sábháil {count} comhad i bPostanna, roimh eagarthóireacht.
Déantar eagarthóireacht ar ghrianghraif nach bhfuil curtha in eagar fós ar dtús.
Priontáil
Páipéar
Ag déanamh an phictiúir le priontáil ar an mbealach céanna le heaspórtáil.
Níorbh fhéidir an pictiúr le priontáil a dhéanamh
Priontálfar ag {width} × {height} cm, {ppi} ppi
Faoi 200 ppi, d’fhéadfadh mionsonraí a bheith bog nuair a fhéachtar go dlúth orthu.
Bog {name}
Cuir an clár in ord
`,
};

export const shareFinishDrafts: FragmentDrafts<Words> = Object.fromEntries(
  (Object.keys(SHARE_FINISH_DRAFT_TEXT) as DraftLanguage[]).map((code) => [code, words(SHARE_FINISH_DRAFT_TEXT[code])]),
) as FragmentDrafts<Words>;
