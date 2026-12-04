import type { DraftLanguage, FragmentDrafts } from './source';
import { shareVideo } from './shareVideo';

/**
 * Drafts of the Share › Video and custom Collage words (`shareVideo.ts`) in every full language. DRAFT: written for
 * meaning without a native speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is.
 *
 * Each language is one line per key, in the order of `shareVideo.ts` (blank lines separate the sections and are
 * ignored). `shareVideoDrafts.test.ts` checks every language has exactly one line per key and the same placeholders,
 * so a missing or shifted line fails the tests rather than showing the wrong words.
 */
type Words = typeof shareVideo;
const KEYS = Object.keys(shareVideo) as (keyof Words)[];

export function draftLines(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
}

function words(text: string): { [K in keyof Words]: string } {
  const lines = draftLines(text);
  return Object.fromEntries(KEYS.map((key, i) => [key, lines[i] ?? shareVideo[key]])) as { [K in keyof Words]: string };
}

/** The raw lines of each language, for the tests. */
export const SHARE_VIDEO_DRAFT_TEXT: Record<DraftLanguage, string> = {
  fr: `
Vidéo
Vidéo
Style
Zoom vers le sujet
Zoom avant
Lente avancée, cadrée sur le sujet
Zoom arrière depuis le sujet
Zoom arrière
Commencer serré, révéler la scène
Avant et après
Avant/après
Volet ou fondu vers votre retouche
RAW contre retouche
Tout droit du capteur, puis finie
Aperçu de l'appareil ici, pas un RAW décodé
Pas un RAW : l'original est montré
Diaporama des choix
Diaporama
Le meilleur de la séance
Transition
Volet
Fondu
Image de départ
Glissez les cadres
Cadre de départ
Cadre de fin
Glisser ou flèches pour déplacer · + et − pour la taille
Réinitialiser les cadres
Aperçu · {shape}
Lire l'aperçu
Mettre l'aperçu en pause
Chronologie
{at} / {total} s
Format
Faire une vidéo {shape}
Durée
Durée de la vidéo
{n} s
Mouvement
Calme
Mouvement lent et doux
Vif
Mouvement plus rapide et vif
Lignes d'habillage à la fin
Vos lignes d'habillage apparaissent en dernier
Afficher aussi sur le canevas Formats
Ajoute une carte ▶ à côté de vos formats
Muette · ajoutez la musique en publiant
MP4 muet · ajoutez la musique en publiant
Enregistrer la vidéo · {width} × {height}
Enregistrer la vidéo
Crée un MP4 muet dans Tâches
Vérification de la vidéo
Ce navigateur ne peut pas créer de vidéos MP4 ici.
Vidéo lancée. La progression est dans Tâches.
Vidéo · {name}
Vidéo · {shape} · {seconds} s
Ouvrir l'onglet Vidéo
Vidéo
Zoom limité : pas assez de pixels
Peu de marge pour zoomer sur cette photo
Vidéo plus petite : la photo a moins de pixels
Sujet incertain : zoom au centre
Mouvement réduit : fondus doux seulement
Sujet trop grand pour rester entier
Avant
Après
RAW décodé
Aperçu de l'appareil
Original
Retouche
Impossible de créer la vidéo.
Vidéo arrêtée.
Trop grande à encoder sur cet appareil.
Les images n'étaient pas prêtes.
Retouchez d'abord cette photo.

✎ Mise en page libre
Déplacez et redimensionnez les cadres vous-même
Terminé
Finir de modifier la mise en page
Ajouter un cadre
Ajouter un cadre vide
Retirer le cadre
Retirer le cadre choisi
Cadre {n}
Glisser déplace · coin redimensionne · flèches ajustent
Redimensionner le cadre {n}
Aligné
Enregistrer la mise en page
Garder cette mise en page pour plus tard
Nom de la mise en page
Mes mises en page
Utiliser {name}
Supprimer {name}
{name} enregistrée.
Donnez un nom à la mise en page.
Trop de mises en page enregistrées.
Ajoutez d'abord un cadre.
Les cadres inclinés ont été redressés.
Les coupes en biais sont devenues des cadres simples.

Modèles
Quatre saisons, même lieu
Un choix daté par saison
Quatre en décalé (réseaux)
Deux colonnes décalées en zigzag
Avant et après
Deux cadres côte à côte
{count} saisons sans photo datée.
{count} choix sans date laissés pour vous.

Couleur…
La couleur de votre choix
Des photos
Une couleur tirée de vos photos
Photo…
Une de vos photos, floutée
Page blanche unie
Page noire unie
Quelle photo flouter

Enregistrer en
JPEG réseaux
Un JPEG pleine taille de la page
Livre photo PDF
PDF prêt à imprimer, photos jamais rééchantillonnées
300 ppp, prêt à imprimer
Format d'impression
Taille de la page imprimée
A4
A3
Fond perdu 3 mm
Marge en plus pour la coupe après impression
⚠ {count} cadres sous 300 ppp
Chaque cadre a 300 ppp ou plus
Pixels pas encore connus
Enregistrer le PDF · {size}
Non enregistré : un cadre serait agrandi.
Le PDF ne peut pas encore imprimer les cadres tournés ou découpés ni la légende : enregistrez cette page en JPEG.
Vidéo enregistrée. Originaux intacts.
Rétablir les réglages par défaut
`,
  de: `
Video
Video
Stil
Zum Motiv zoomen
Hineinzoomen
Langsam hinein, auf das Motiv gerahmt
Vom Motiv wegzoomen
Herauszoomen
Nah beginnen, dann die Szene zeigen
Vorher und nachher
Vorher/nachher
Wischen oder überblenden zur Bearbeitung
RAW vs. Bearbeitung
Direkt vom Sensor, dann fertig
Hier Kameravorschau, keine RAW-Entwicklung
Kein RAW: das Original wird gezeigt
Diashow der Auswahl
Diashow
Das Beste des Shootings
Übergang
Wischen
Überblenden
Startbild
Rahmen ziehen
Startrahmen
Endrahmen
Ziehen oder Pfeile bewegen · + und − ändern die Größe
Rahmen zurücksetzen
Vorschau · {shape}
Vorschau abspielen
Vorschau anhalten
Zeitleiste
{at} / {total} s
Format
Ein {shape}-Video machen
Länge
Wie lange das Video läuft
{n} s
Bewegung
Ruhig
Langsame, sanfte Bewegung
Lebhaft
Schnellere, lebhaftere Bewegung
Überlagerungszeilen am Ende
Ihre Überlagerungszeilen erscheinen zuletzt
Auch auf der Formate-Fläche zeigen
Fügt eine ▶-Karte neben Ihren Formaten hinzu
Stumm · Musik beim Posten hinzufügen
Stummes MP4 · Musik beim Posten hinzufügen
Video speichern · {width} × {height}
Video speichern
Erstellt ein stummes MP4 unter Aufgaben
Videounterstützung wird geprüft
Dieser Browser kann hier keine MP4-Videos erstellen.
Video gestartet. Fortschritt unter Aufgaben.
Video · {name}
Video · {shape} · {seconds} s
Video-Tab öffnen
Video
Zoom begrenzt: zu wenige Pixel
Wenig Raum zum Zoomen in diesem Foto
Kleineres Video: das Foto hat weniger Pixel
Kein sicheres Motiv: Zoom zur Mitte
Weniger Bewegung: nur sanfte Überblendungen
Motiv zu groß, um ganz zu bleiben
Vorher
Nachher
RAW-Entwicklung
Kameravorschau
Original
Bearbeitung
Das Video konnte nicht erstellt werden.
Video gestoppt.
Zu groß zum Kodieren auf diesem Gerät.
Die Bilder waren nicht bereit.
Bearbeiten Sie dieses Foto zuerst.

✎ Eigenes Layout
Rahmen selbst verschieben und skalieren
Fertig
Layout-Änderung beenden
Rahmen hinzufügen
Einen leeren Rahmen hinzufügen
Rahmen entfernen
Den gewählten Rahmen entfernen
Rahmen {n}
Ziehen verschiebt · Ecke skaliert · Pfeile schieben
Rahmen {n} skalieren
Eingerastet
Layout speichern
Dieses Layout für später behalten
Name des Layouts
Meine Layouts
{name} verwenden
{name} löschen
{name} gespeichert.
Geben Sie dem Layout einen Namen.
Zu viele gespeicherte Layouts.
Fügen Sie zuerst einen Rahmen hinzu.
Gekippte Rahmen wurden gerade gestellt.
Schräge Schnitte wurden zu einfachen Rahmen.

Vorlagen
Vier Jahreszeiten, gleicher Ort
Ein datiertes Foto je Jahreszeit
Vier versetzt (sozial)
Zwei versetzte Spalten im Zickzack
Vorher und nachher
Zwei Rahmen nebeneinander
{count} Jahreszeiten ohne datiertes Foto.
{count} Fotos ohne Datum bleiben für Sie.

Farbe…
Eine beliebige Farbe
Aus Fotos
Eine Farbe aus Ihren Fotos
Foto…
Eines Ihrer Fotos, unscharf
Schlichte weiße Seite
Schlichte schwarze Seite
Welches Foto weichzeichnen

Speichern als
Social-JPEG
Ein JPEG der Seite in voller Größe
PDF-Fotobuch
Druckfertiges PDF, Fotos nie neu berechnet
300 ppi, druckfertig
Druckgröße
Gedruckte Seitengröße
A4
A3
3 mm Beschnitt
Zusätzlicher Rand zum Beschneiden nach dem Druck
⚠ {count} Rahmen unter 300 ppi
Jeder Rahmen hat 300 ppi oder mehr
Pixel noch nicht bekannt
PDF speichern · {size}
Nicht gespeichert: ein Rahmen würde vergrößert.
Das PDF kann gedrehte oder zugeschnittene Rahmen und Bildunterschriften noch nicht drucken: Speichere diese Seite als JPEG.
Video gespeichert. Originale unberührt.
Auf Standard zurücksetzen
`,
  es: `
Vídeo
Vídeo
Estilo
Zoom al sujeto
Acercar
Avance lento, encuadrado en el sujeto
Alejar desde el sujeto
Alejar
Empieza cerca, muestra la escena
Antes y después
Antes/después
Cortinilla o fundido a tu edición
RAW frente a edición
Directo del sensor, luego terminada
Aquí vista previa de la cámara, no RAW revelado
No es RAW: se muestra el original
Pase de tus elegidas
Pase
Lo mejor de la sesión
Transición
Cortinilla
Fundido
Fotograma inicial
Arrastra los recuadros
Recuadro inicial
Recuadro final
Arrastra o flechas mueven · + y − cambian tamaño
Restablecer recuadros
Vista previa · {shape}
Reproducir vista previa
Pausar vista previa
Línea de tiempo
{at} / {total} s
Formato
Hacer un vídeo {shape}
Duración
Cuánto dura el vídeo
{n} s
Movimiento
Tranquilo
Movimiento lento y suave
Vivo
Movimiento más rápido y vivo
Filas superpuestas al final
Tus filas superpuestas aparecen al final
Mostrar también en el lienzo de formatos
Añade una tarjeta ▶ junto a tus formatos
Sin sonido · añade música al publicar
MP4 sin sonido · añade música al publicar
Guardar vídeo · {width} × {height}
Guardar vídeo
Crea un MP4 sin sonido en Tareas
Comprobando el vídeo
Este navegador no puede crear vídeos MP4 aquí.
Vídeo iniciado. El progreso está en Tareas.
Vídeo · {name}
Vídeo · {shape} · {seconds} s
Abrir la pestaña Vídeo
Vídeo
Zoom limitado: faltan píxeles
Poco margen para acercar en esta foto
Vídeo más pequeño: la foto tiene menos píxeles
Sujeto dudoso: zoom al centro
Movimiento reducido: solo fundidos suaves
Sujeto demasiado grande para verlo entero
Antes
Después
RAW revelado
Vista previa de la cámara
Original
Edición
No se pudo crear el vídeo.
Vídeo detenido.
Demasiado grande para codificar en este dispositivo.
Las imágenes no estaban listas.
Edita primero esta foto.

✎ Diseño propio
Mueve y cambia el tamaño de los marcos
Hecho
Terminar de cambiar el diseño
Añadir marco
Añadir un marco vacío
Quitar marco
Quitar el marco elegido
Marco {n}
Arrastrar mueve · esquina cambia tamaño · flechas ajustan
Cambiar tamaño del marco {n}
Ajustado
Guardar diseño
Guardar este diseño para usarlo otra vez
Nombre del diseño
Mis diseños
Usar {name}
Eliminar {name}
{name} guardado.
Ponle un nombre al diseño.
Demasiados diseños guardados.
Añade primero un marco.
Los marcos inclinados se enderezaron.
Los cortes en ángulo pasaron a marcos simples.

Plantillas
Cuatro estaciones, mismo lugar
Una foto con fecha por estación
Cuatro escalonadas (redes)
Dos columnas desplazadas en zigzag
Antes y después
Dos marcos lado a lado
{count} estaciones sin foto con fecha.
{count} fotos sin fecha quedan para ti.

Color…
El color que quieras
De las fotos
Un color sacado de tus fotos
Foto…
Una de tus fotos, desenfocada
Página blanca lisa
Página negra lisa
Qué foto desenfocar

Guardar como
JPEG para redes
Un JPEG de la página a tamaño completo
Fotolibro PDF
PDF listo para imprimir, fotos nunca remuestreadas
300 ppp, listo para imprimir
Tamaño de impresión
Tamaño de la página impresa
A4
A3
Sangrado de 3 mm
Borde extra para recortar tras imprimir
⚠ {count} marcos por debajo de 300 ppp
Cada marco tiene 300 ppp o más
Píxeles aún no conocidos
Guardar PDF · {size}
No guardado: un marco se ampliaría.
El PDF aún no puede imprimir marcos girados o recortados ni un pie de foto: guarda esta página como JPEG.
Vídeo guardado. Originales intactos.
Restablecer valores predeterminados
`,
  it: `
Video
Video
Stile
Zoom sul soggetto
Avvicina
Lento avvicinamento, inquadrato sul soggetto
Allontana dal soggetto
Allontana
Parti vicino, rivela la scena
Prima e dopo
Prima/dopo
Tendina o dissolvenza verso la modifica
RAW contro modifica
Dritto dal sensore, poi finita
Qui anteprima della fotocamera, non RAW sviluppato
Non è RAW: è mostrato l'originale
Presentazione delle scelte
Presentazione
Il meglio della sessione
Transizione
Tendina
Dissolvenza
Fotogramma iniziale
Trascina i riquadri
Riquadro iniziale
Riquadro finale
Trascina o frecce spostano · + e − ridimensionano
Ripristina riquadri
Anteprima · {shape}
Riproduci anteprima
Metti in pausa l'anteprima
Linea temporale
{at} / {total} s
Formato
Crea un video {shape}
Durata
Quanto dura il video
{n} s
Movimento
Calmo
Movimento lento e dolce
Vivace
Movimento più rapido e vivace
Righe in sovraimpressione alla fine
Le tue righe compaiono per ultime
Mostra anche nella tela dei formati
Aggiunge una scheda ▶ accanto ai formati
Muto · aggiungi musica quando pubblichi
MP4 muto · aggiungi musica quando pubblichi
Salva video · {width} × {height}
Salva video
Crea un MP4 muto in Attività
Verifica del video
Questo browser non può creare video MP4 qui.
Video avviato. L'avanzamento è in Attività.
Video · {name}
Video · {shape} · {seconds} s
Apri la scheda Video
Video
Zoom limitato: pixel insufficienti
Poco spazio per lo zoom in questa foto
Video più piccolo: la foto ha meno pixel
Soggetto incerto: zoom al centro
Movimento ridotto: solo dissolvenze dolci
Soggetto troppo grande per restare intero
Prima
Dopo
RAW sviluppato
Anteprima fotocamera
Originale
Modifica
Impossibile creare il video.
Video interrotto.
Troppo grande da codificare su questo dispositivo.
Le immagini non erano pronte.
Modifica prima questa foto.

✎ Layout libero
Sposta e ridimensiona tu le cornici
Fatto
Termina le modifiche al layout
Aggiungi cornice
Aggiungi una cornice vuota
Rimuovi cornice
Rimuovi la cornice scelta
Cornice {n}
Trascina sposta · angolo ridimensiona · frecce spostano
Ridimensiona la cornice {n}
Agganciata
Salva layout
Tieni questo layout per riusarlo
Nome del layout
I miei layout
Usa {name}
Elimina {name}
{name} salvato.
Dai un nome al layout.
Troppi layout salvati.
Aggiungi prima una cornice.
Le cornici inclinate sono state raddrizzate.
I tagli obliqui sono diventati cornici semplici.

Modelli
Quattro stagioni, stesso luogo
Una scelta datata per stagione
Quattro sfalsate (social)
Due colonne sfalsate a zigzag
Prima e dopo
Due cornici affiancate
{count} stagioni senza foto datata.
{count} scelte senza data restano a te.

Colore…
Qualsiasi colore
Dalle foto
Un colore preso dalle tue foto
Foto…
Una delle tue foto, sfocata
Pagina bianca semplice
Pagina nera semplice
Quale foto sfocare

Salva come
JPEG social
Un JPEG della pagina a piena grandezza
Fotolibro PDF
PDF pronto per la stampa, foto mai ricampionate
300 ppi, pronto per la stampa
Formato di stampa
Dimensione della pagina stampata
A4
A3
Abbondanza di 3 mm
Bordo extra per il taglio dopo la stampa
⚠ {count} cornici sotto i 300 ppi
Ogni cornice ha 300 ppi o più
Pixel non ancora noti
Salva PDF · {size}
Non salvato: una cornice verrebbe ingrandita.
Il PDF non può ancora stampare cornici ruotate o sagomate né una didascalia: salva questa pagina come JPEG.
Video salvato. Originali intatti.
Ripristina predefiniti
`,
  pt: `
Vídeo
Vídeo
Estilo
Zoom ao motivo
Aproximar
Aproximação lenta, enquadrada no motivo
Afastar a partir do motivo
Afastar
Começa perto, revela a cena
Antes e depois
Antes/depois
Cortina ou dissolvência para a edição
RAW vs edição
Direto do sensor, depois acabada
Aqui pré-visualização da câmara, não RAW revelado
Não é RAW: mostra-se o original
Apresentação das escolhas
Apresentação
O melhor da sessão
Transição
Cortina
Dissolvência
Imagem inicial
Arraste as caixas
Caixa inicial
Caixa final
Arrastar ou setas movem · + e − redimensionam
Repor caixas
Pré-visualização · {shape}
Reproduzir pré-visualização
Pausar pré-visualização
Linha temporal
{at} / {total} s
Formato
Fazer um vídeo {shape}
Duração
Quanto tempo dura o vídeo
{n} s
Movimento
Calmo
Movimento lento e suave
Vivo
Movimento mais rápido e vivo
Linhas sobrepostas no fim
As suas linhas aparecem por último
Mostrar também na tela de formatos
Adiciona um cartão ▶ junto aos formatos
Sem som · junte música ao publicar
MP4 sem som · junte música ao publicar
Guardar vídeo · {width} × {height}
Guardar vídeo
Cria um MP4 sem som em Tarefas
A verificar o vídeo
Este navegador não consegue criar vídeos MP4 aqui.
Vídeo iniciado. O progresso está em Tarefas.
Vídeo · {name}
Vídeo · {shape} · {seconds} s
Abrir o separador Vídeo
Vídeo
Zoom limitado: faltam píxeis
Pouco espaço para aproximar nesta foto
Vídeo mais pequeno: a foto tem menos píxeis
Motivo incerto: zoom ao centro
Movimento reduzido: só dissolvências suaves
Motivo grande demais para ficar inteiro
Antes
Depois
RAW revelado
Pré-visualização da câmara
Original
Edição
Não foi possível criar o vídeo.
Vídeo parado.
Grande demais para codificar neste dispositivo.
As imagens não estavam prontas.
Edite primeiro esta foto.

✎ Esquema próprio
Mova e redimensione as molduras
Concluído
Terminar de alterar o esquema
Adicionar moldura
Adicionar uma moldura vazia
Remover moldura
Remover a moldura escolhida
Moldura {n}
Arrastar move · canto redimensiona · setas ajustam
Redimensionar a moldura {n}
Encaixada
Guardar esquema
Guardar este esquema para reutilizar
Nome do esquema
Os meus esquemas
Usar {name}
Eliminar {name}
{name} guardado.
Dê um nome ao esquema.
Demasiados esquemas guardados.
Adicione primeiro uma moldura.
As molduras inclinadas foram endireitadas.
Os cortes em ângulo passaram a molduras simples.

Modelos
Quatro estações, mesmo lugar
Uma escolha datada por estação
Quatro desencontradas (redes)
Duas colunas desfasadas em ziguezague
Antes e depois
Duas molduras lado a lado
{count} estações sem foto datada.
{count} escolhas sem data ficam para si.

Cor…
Qualquer cor
Das fotos
Uma cor tirada das suas fotos
Foto…
Uma das suas fotos, desfocada
Página branca lisa
Página preta lisa
Que foto desfocar

Guardar como
JPEG para redes
Um JPEG da página em tamanho total
Fotolivro PDF
PDF pronto a imprimir, fotos nunca reamostradas
300 ppp, pronto a imprimir
Tamanho de impressão
Tamanho da página impressa
A4
A3
Sangria de 3 mm
Margem extra para o corte após imprimir
⚠ {count} molduras abaixo de 300 ppp
Cada moldura tem 300 ppp ou mais
Píxeis ainda desconhecidos
Guardar PDF · {size}
Não guardado: uma moldura seria ampliada.
O PDF ainda não consegue imprimir molduras rodadas ou recortadas nem uma legenda: guarde esta página como JPEG.
Vídeo guardado. Originais intactos.
Repor predefinições
`,
  nl: `
Video
Video
Stijl
Inzoomen op het onderwerp
Inzoomen
Langzaam naar binnen, op het onderwerp
Uitzoomen vanaf het onderwerp
Uitzoomen
Begin dichtbij, toon de scène
Voor en na
Voor/na
Veeg of overvloei naar je bewerking
RAW vs bewerking
Recht van de sensor, dan af
Hier cameravoorbeeld, geen RAW-ontwikkeling
Geen RAW: het origineel wordt getoond
Diavoorstelling van je keuzes
Diavoorstelling
Het beste van de shoot
Overgang
Veeg
Overvloeien
Beginbeeld
Sleep de kaders
Beginkader
Eindkader
Slepen of pijlen verplaatsen · + en − schalen
Kaders herstellen
Voorbeeld · {shape}
Voorbeeld afspelen
Voorbeeld pauzeren
Tijdlijn
{at} / {total} s
Formaat
Een {shape}-video maken
Lengte
Hoe lang de video duurt
{n} s
Beweging
Rustig
Langzame, zachte beweging
Levendig
Snellere, levendigere beweging
Overlayregels aan het eind
Je overlayregels verschijnen als laatste
Ook op het formatencanvas tonen
Voegt een ▶-kaart naast je formaten toe
Zonder geluid · voeg muziek toe bij plaatsen
MP4 zonder geluid · voeg muziek toe bij plaatsen
Video bewaren · {width} × {height}
Video bewaren
Maakt een MP4 zonder geluid in Taken
Video-ondersteuning controleren
Deze browser kan hier geen MP4-video's maken.
Video gestart. De voortgang staat in Taken.
Video · {name}
Video · {shape} · {seconds} s
Het tabblad Video openen
Video
Zoom beperkt: te weinig pixels
Weinig ruimte om in te zoomen in deze foto
Kleinere video: de foto heeft minder pixels
Geen zeker onderwerp: zoomt naar het midden
Minder beweging: alleen zachte overgangen
Onderwerp te groot om heel te houden
Voor
Na
RAW-ontwikkeling
Cameravoorbeeld
Origineel
Bewerking
De video kon niet worden gemaakt.
Video gestopt.
Te groot om op dit apparaat te coderen.
De beelden waren niet klaar.
Bewerk eerst deze foto.

✎ Eigen indeling
Verplaats en schaal de kaders zelf
Klaar
Stop met de indeling aanpassen
Kader toevoegen
Een leeg kader toevoegen
Kader verwijderen
Het gekozen kader verwijderen
Kader {n}
Slepen verplaatst · hoek schaalt · pijlen schuiven
Kader {n} schalen
Uitgelijnd
Indeling bewaren
Deze indeling bewaren voor later
Naam van de indeling
Mijn indelingen
{name} gebruiken
{name} verwijderen
{name} bewaard.
Geef de indeling een naam.
Te veel bewaarde indelingen.
Voeg eerst een kader toe.
Schuine kaders zijn rechtgezet.
Schuine sneden werden gewone kaders.

Sjablonen
Vier seizoenen, zelfde plek
Eén gedateerde keuze per seizoen
Vier verspringend (sociaal)
Twee verschoven kolommen in zigzag
Voor en na
Twee kaders naast elkaar
{count} seizoenen zonder gedateerde foto.
{count} keuzes zonder datum blijven voor jou.

Kleur…
Elke kleur die je wilt
Uit foto's
Een kleur uit je foto's
Foto…
Een van je foto's, vervaagd
Effen witte pagina
Effen zwarte pagina
Welke foto vervagen

Bewaren als
Sociale JPEG
Eén JPEG van de pagina op volle grootte
PDF-fotoboek
Drukklare PDF, foto's nooit herbemonsterd
300 ppi, drukklaar
Drukformaat
Formaat van de gedrukte pagina
A4
A3
3 mm afloop
Extra rand om bij te snijden na het drukken
⚠ {count} kaders onder 300 ppi
Elk kader heeft 300 ppi of meer
Pixels nog niet bekend
PDF bewaren · {size}
Niet bewaard: een kader zou worden vergroot.
De pdf kan gedraaide of gevormde kaders en een bijschrift nog niet afdrukken: bewaar deze pagina als JPEG.
Video bewaard. Originelen onaangeroerd.
Standaardwaarden herstellen
`,
  da: `
Video
Video
Stil
Zoom ind på motivet
Zoom ind
Langsomt ind, beskåret om motivet
Zoom ud fra motivet
Zoom ud
Start tæt på, vis scenen
Før og efter
Før/efter
Vis eller tonovergang til din redigering
RAW mod redigering
Lige fra sensoren, så færdig
Kameraforhåndsvisning her, ikke RAW-fremkaldt
Ikke RAW: originalen vises
Diasshow af dine valg
Diasshow
Det bedste fra fotograferingen
Overgang
Vis
Tonovergang
Startbillede
Træk boksene
Startboks
Slutboks
Træk eller pile flytter · + og − ændrer størrelse
Nulstil bokse
Forhåndsvisning · {shape}
Afspil forhåndsvisning
Sæt forhåndsvisning på pause
Tidslinje
{at} / {total} s
Format
Lav en {shape}-video
Længde
Hvor længe videoen varer
{n} s
Bevægelse
Rolig
Langsom, blid bevægelse
Livlig
Hurtigere, livligere bevægelse
Overlejringslinjer til sidst
Dine overlejringslinjer kommer sidst
Vis også på formatlærredet
Tilføjer et ▶-kort ved dine formater
Uden lyd · tilføj musik, når du poster
MP4 uden lyd · tilføj musik, når du poster
Gem video · {width} × {height}
Gem video
Laver en MP4 uden lyd i Opgaver
Tjekker videounderstøttelse
Denne browser kan ikke lave MP4-videoer her.
Video startet. Fremskridt står i Opgaver.
Video · {name}
Video · {shape} · {seconds} s
Åbn fanen Video
Video
Zoom begrænset: for få pixels
Lidt plads til at zoome i dette foto
Mindre video: fotoet har færre pixels
Usikkert motiv: zoomer mod midten
Mindre bevægelse: kun bløde overgange
Motivet er for stort til at være helt med
Før
Efter
RAW-fremkaldt
Kameraforhåndsvisning
Original
Redigering
Videoen kunne ikke laves.
Video stoppet.
For stor til at kode på denne enhed.
Billederne var ikke klar.
Rediger dette foto først.

✎ Eget layout
Flyt og tilpas rammerne selv
Færdig
Afslut ændring af layoutet
Tilføj ramme
Tilføj en tom ramme
Fjern ramme
Fjern den valgte ramme
Ramme {n}
Træk flytter · hjørne skalerer · pile skubber
Tilpas ramme {n}
Låst fast
Gem layout
Gem dette layout til senere
Layoutets navn
Mine layouts
Brug {name}
Slet {name}
{name} gemt.
Giv layoutet et navn.
For mange gemte layouts.
Tilføj først en ramme.
Skrå rammer blev rettet op.
Skrå snit blev til almindelige rammer.

Skabeloner
Fire årstider, samme sted
Ét dateret valg for hver årstid
Fire forskudt (sociale)
To forskudte kolonner i zigzag
Før og efter
To rammer side om side
{count} årstider uden dateret foto.
{count} valg uden dato venter på dig.

Farve…
Enhver farve
Fra fotos
En farve fra dine fotos
Foto…
Et af dine fotos, sløret
Ren hvid side
Ren sort side
Hvilket foto skal sløres

Gem som
Social JPEG
Én JPEG af siden i fuld størrelse
PDF-fotobog
Trykklar PDF, fotos aldrig omsamplet
300 ppi, trykklar
Trykstørrelse
Den trykte sides størrelse
A4
A3
3 mm beskæring
Ekstra kant til beskæring efter tryk
⚠ {count} rammer under 300 ppi
Hver ramme har 300 ppi eller mere
Pixels endnu ukendte
Gem PDF · {size}
Ikke gemt: en ramme ville blive forstørret.
PDF'en kan endnu ikke udskrive drejede eller formede rammer eller en billedtekst: gem siden som JPEG.
Video gemt. Originaler urørte.
Nulstil til standard
`,
  sv: `
Video
Video
Stil
Zooma mot motivet
Zooma in
Långsamt in, beskuret kring motivet
Zooma ut från motivet
Zooma ut
Börja nära, visa scenen
Före och efter
Före/efter
Svep eller övertoning till din redigering
RAW mot redigering
Direkt från sensorn, sedan klar
Kameraförhandsvisning här, inte RAW-framkallad
Inte RAW: originalet visas
Bildspel med dina val
Bildspel
Det bästa från fotograferingen
Övergång
Svep
Övertoning
Startbild
Dra rutorna
Startruta
Slutruta
Dra eller pilar flyttar · + och − ändrar storlek
Återställ rutor
Förhandsvisning · {shape}
Spela förhandsvisning
Pausa förhandsvisning
Tidslinje
{at} / {total} s
Format
Gör en {shape}-video
Längd
Hur länge videon pågår
{n} s
Rörelse
Lugn
Långsam, mjuk rörelse
Livlig
Snabbare, livligare rörelse
Överlagringsrader i slutet
Dina överlagringsrader kommer sist
Visa även på formatduken
Lägger till ett ▶-kort bredvid formaten
Utan ljud · lägg till musik när du publicerar
MP4 utan ljud · lägg till musik när du publicerar
Spara video · {width} × {height}
Spara video
Gör en MP4 utan ljud i Jobb
Kontrollerar videostöd
Den här webbläsaren kan inte göra MP4-videor här.
Video startad. Förloppet finns i Jobb.
Video · {name}
Video · {shape} · {seconds} s
Öppna fliken Video
Video
Zoom begränsad: för få pixlar
Lite utrymme att zooma i det här fotot
Mindre video: fotot har färre pixlar
Osäkert motiv: zoomar mot mitten
Mindre rörelse: bara mjuka övertoningar
Motivet är för stort för att hållas helt
Före
Efter
RAW-framkallad
Kameraförhandsvisning
Original
Redigering
Videon kunde inte göras.
Video stoppad.
För stor att koda på den här enheten.
Bilderna var inte klara.
Redigera det här fotot först.

✎ Egen layout
Flytta och ändra storlek på ramarna själv
Klar
Sluta ändra layouten
Lägg till ram
Lägg till en tom ram
Ta bort ram
Ta bort den valda ramen
Ram {n}
Dra flyttar · hörn ändrar storlek · pilar knuffar
Ändra storlek på ram {n}
Fäst
Spara layout
Behåll layouten till senare
Layoutens namn
Mina layouter
Använd {name}
Radera {name}
{name} sparad.
Ge layouten ett namn.
För många sparade layouter.
Lägg till en ram först.
Lutande ramar rätades upp.
Sneda snitt blev vanliga ramar.

Mallar
Fyra årstider, samma plats
Ett daterat val per årstid
Fyra förskjutna (sociala)
Två förskjutna kolumner i sicksack
Före och efter
Två ramar sida vid sida
{count} årstider utan daterat foto.
{count} val utan datum lämnas åt dig.

Färg…
Vilken färg du vill
Från foton
En färg hämtad från dina foton
Foto…
Ett av dina foton, suddigt
Enkel vit sida
Enkel svart sida
Vilket foto ska bli suddigt

Spara som
Social JPEG
En JPEG av sidan i full storlek
PDF-fotobok
Tryckfärdig PDF, foton samplas aldrig om
300 ppi, tryckfärdig
Tryckstorlek
Den tryckta sidans storlek
A4
A3
3 mm utfall
Extra kant att skära bort efter tryck
⚠ {count} ramar under 300 ppi
Varje ram har 300 ppi eller mer
Pixlar ännu okända
Spara PDF · {size}
Inte sparad: en ram skulle förstoras.
PDF:en kan ännu inte skriva ut vridna eller formade ramar eller en bildtext: spara sidan som JPEG.
Video sparad. Originalen orörda.
Återställ standard
`,
  nb: `
Video
Video
Stil
Zoom inn på motivet
Zoom inn
Rolig inn, beskåret rundt motivet
Zoom ut fra motivet
Zoom ut
Start nært, vis scenen
Før og etter
Før/etter
Sveip eller overtoning til redigeringen
RAW mot redigering
Rett fra sensoren, så ferdig
Kameraforhåndsvisning her, ikke RAW-fremkalt
Ikke RAW: originalen vises
Lysbildefremvisning av valgene
Lysbilder
Det beste fra fotograferingen
Overgang
Sveip
Overtoning
Startbilde
Dra boksene
Startboks
Sluttboks
Dra eller piler flytter · + og − endrer størrelse
Tilbakestill bokser
Forhåndsvisning · {shape}
Spill av forhåndsvisning
Sett forhåndsvisning på pause
Tidslinje
{at} / {total} s
Format
Lag en {shape}-video
Lengde
Hvor lenge videoen varer
{n} s
Bevegelse
Rolig
Langsom, myk bevegelse
Livlig
Raskere, livligere bevegelse
Overleggslinjer til slutt
Overleggslinjene dine kommer sist
Vis også på formatlerretet
Legger til et ▶-kort ved formatene
Uten lyd · legg til musikk når du poster
MP4 uten lyd · legg til musikk når du poster
Lagre video · {width} × {height}
Lagre video
Lager en MP4 uten lyd i Jobber
Sjekker videostøtte
Denne nettleseren kan ikke lage MP4-videoer her.
Video startet. Fremdriften står i Jobber.
Video · {name}
Video · {shape} · {seconds} s
Åpne fanen Video
Video
Zoom begrenset: for få piksler
Lite rom for å zoome i dette bildet
Mindre video: bildet har færre piksler
Usikkert motiv: zoomer mot midten
Mindre bevegelse: bare myke overtoninger
Motivet er for stort til å være helt med
Før
Etter
RAW-fremkalt
Kameraforhåndsvisning
Original
Redigering
Videoen kunne ikke lages.
Video stoppet.
For stor til å kode på denne enheten.
Bildene var ikke klare.
Rediger dette bildet først.

✎ Egen layout
Flytt og endre størrelse på rammene selv
Ferdig
Avslutt endring av layouten
Legg til ramme
Legg til en tom ramme
Fjern ramme
Fjern den valgte rammen
Ramme {n}
Dra flytter · hjørne skalerer · piler dytter
Endre størrelse på ramme {n}
Festet
Lagre layout
Behold layouten til senere
Navn på layouten
Mine layouter
Bruk {name}
Slett {name}
{name} lagret.
Gi layouten et navn.
For mange lagrede layouter.
Legg til en ramme først.
Skrå rammer ble rettet opp.
Skrå snitt ble vanlige rammer.

Maler
Fire årstider, samme sted
Ett datert valg per årstid
Fire forskjøvet (sosiale)
To forskjøvne kolonner i sikksakk
Før og etter
To rammer side om side
{count} årstider uten datert bilde.
{count} valg uten dato venter på deg.

Farge…
Hvilken farge du vil
Fra bilder
En farge hentet fra bildene dine
Bilde…
Et av bildene dine, uskarpt
Ren hvit side
Ren svart side
Hvilket bilde skal gjøres uskarpt

Lagre som
Sosial JPEG
Én JPEG av siden i full størrelse
PDF-fotobok
Trykkferdig PDF, bilder aldri omsamplet
300 ppi, trykkferdig
Trykkstørrelse
Størrelsen på den trykte siden
A4
A3
3 mm utfallende
Ekstra kant til beskjæring etter trykk
⚠ {count} rammer under 300 ppi
Hver ramme har 300 ppi eller mer
Piksler ikke kjent ennå
Lagre PDF · {size}
Ikke lagret: en ramme ville blitt forstørret.
PDF-en kan ennå ikke skrive ut roterte eller formede rammer eller en bildetekst: lagre siden som JPEG.
Video lagret. Originalene urørt.
Tilbakestill til standard
`,
  fi: `
Video
Video
Tyyli
Zoomaa kohteeseen
Lähennä
Hidas lähennys, rajattu kohteeseen
Loitonna kohteesta
Loitonna
Aloita läheltä, paljasta näkymä
Ennen ja jälkeen
Ennen/jälkeen
Pyyhkäisy tai ristihäivytys muokkaukseen
RAW vs muokkaus
Suoraan kennolta, sitten valmis
Tässä kameran esikatselu, ei RAW-kehitys
Ei RAW: näytetään alkuperäinen
Valintojen diaesitys
Diaesitys
Kuvauksen parhaat
Siirtymä
Pyyhkäisy
Ristihäivytys
Alkukuva
Vedä laatikoita
Alkulaatikko
Loppulaatikko
Veto tai nuolet siirtävät · + ja − muuttavat kokoa
Palauta laatikot
Esikatselu · {shape}
Toista esikatselu
Keskeytä esikatselu
Aikajana
{at} / {total} s
Formaatti
Tee {shape}-video
Pituus
Kuinka kauan video kestää
{n} s
Liike
Rauhallinen
Hidas, pehmeä liike
Eloisa
Nopeampi, eloisampi liike
Päällysrivit lopussa
Päällysrivisi tulevat viimeisenä
Näytä myös muotokankaalla
Lisää ▶-kortin formaattiesi viereen
Äänetön · lisää musiikki julkaistessa
Äänetön MP4 · lisää musiikki julkaistessa
Tallenna video · {width} × {height}
Tallenna video
Tekee äänettömän MP4:n Töihin
Tarkistetaan videotuki
Tämä selain ei voi tehdä MP4-videoita täällä.
Video aloitettu. Edistyminen näkyy Töissä.
Video · {name}
Video · {shape} · {seconds} s
Avaa Video-välilehti
Video
Zoomaus rajattu: liian vähän pikseleitä
Vähän tilaa zoomata tässä kuvassa
Pienempi video: kuvassa on vähemmän pikseleitä
Epävarma kohde: zoomaa keskelle
Vähemmän liikettä: vain pehmeät häivytykset
Kohde liian suuri pysymään kokonaan
Ennen
Jälkeen
RAW-kehitys
Kameran esikatselu
Alkuperäinen
Muokkaus
Videota ei voitu tehdä.
Video pysäytetty.
Liian suuri koodattavaksi tällä laitteella.
Kuvat eivät olleet valmiita.
Muokkaa tätä kuvaa ensin.

✎ Oma asettelu
Siirrä ja muuta kehyksiä itse
Valmis
Lopeta asettelun muokkaus
Lisää kehys
Lisää tyhjä kehys
Poista kehys
Poista valittu kehys
Kehys {n}
Veto siirtää · kulma muuttaa kokoa · nuolet tönäisevät
Muuta kehyksen {n} kokoa
Kohdistettu
Tallenna asettelu
Säilytä asettelu myöhempää varten
Asettelun nimi
Omat asettelut
Käytä: {name}
Poista: {name}
{name} tallennettu.
Anna asettelulle nimi.
Liian monta tallennettua asettelua.
Lisää ensin kehys.
Kallistetut kehykset suoristettiin.
Vinot leikkaukset muuttuivat tavallisiksi kehyksiksi.

Mallit
Neljä vuodenaikaa, sama paikka
Yksi päivätty valinta kullekin vuodenajalle
Neljä porrastettua (some)
Kaksi siirrettyä saraketta siksakissa
Ennen ja jälkeen
Kaksi kehystä vierekkäin
{count} vuodenajalta puuttuu päivätty kuva.
{count} päiväämätöntä valintaa jää sinulle.

Väri…
Mikä tahansa väri
Kuvista
Kuvistasi poimittu väri
Kuva…
Yksi kuvistasi sumennettuna
Pelkkä valkoinen sivu
Pelkkä musta sivu
Mikä kuva sumennetaan

Tallenna muodossa
Some-JPEG
Yksi täysikokoinen JPEG sivusta
PDF-kuvakirja
Painovalmis PDF, kuvia ei koskaan uudelleennäytteistetä
300 ppi, painovalmis
Painokoko
Painetun sivun koko
A4
A3
3 mm leikkuuvara
Lisäreuna leikkaamiseen painon jälkeen
⚠ {count} kehystä alle 300 ppi
Jokaisessa kehyksessä on vähintään 300 ppi
Pikseleitä ei vielä tiedetä
Tallenna PDF · {size}
Ei tallennettu: kehys suurennettaisiin.
PDF ei vielä osaa tulostaa käännettyjä tai muotoiltuja kehyksiä eikä kuvatekstiä: tallenna sivu JPEG-muodossa.
Video tallennettu. Alkuperäiset koskemattomia.
Palauta oletukset
`,
  is: `
Myndband
Myndband
Stíll
Súma að myndefninu
Súma inn
Hæg nálgun, römmuð um myndefnið
Súma út frá myndefninu
Súma út
Byrja nálægt, sýna umhverfið
Fyrir og eftir
Fyrir/eftir
Strok eða deyfing yfir í breytinguna
RAW á móti breytingu
Beint af flögunni, svo fullunnin
Hér forsýn myndavélar, ekki RAW-framköllun
Ekki RAW: frumritið er sýnt
Myndasýning valinna mynda
Myndasýning
Það besta úr tökunni
Skipting
Strok
Deyfing
Upphafsmynd
Dragðu reitina
Upphafsreitur
Lokareitur
Draga eða örvar færa · + og − breyta stærð
Endurstilla reiti
Forsýn · {shape}
Spila forsýn
Gera hlé á forsýn
Tímalína
{at} / {total} s
Snið
Búa til {shape} myndband
Lengd
Hve lengi myndbandið varir
{n} s
Hreyfing
Róleg
Hæg, mjúk hreyfing
Lífleg
Hraðari, líflegri hreyfing
Yfirlagslínur í lokin
Yfirlagslínurnar koma síðast
Sýna líka á sniðastriganum
Bætir ▶-spjaldi við hlið sniðanna
Hljóðlaust · bættu við tónlist þegar þú birtir
Hljóðlaust MP4 · bættu við tónlist þegar þú birtir
Vista myndband · {width} × {height}
Vista myndband
Býr til hljóðlaust MP4 í Verkum
Athuga stuðning við myndband
Þessi vafri getur ekki búið til MP4-myndbönd hér.
Myndband hafið. Framvindan er í Verkum.
Myndband · {name}
Myndband · {shape} · {seconds} s
Opna flipann Myndband
Myndband
Súm takmarkað: of fáir dílar
Lítið rými til að súma í þessari mynd
Minna myndband: myndin hefur færri díla
Óvisst myndefni: súmar að miðju
Minni hreyfing: aðeins mjúkar deyfingar
Myndefnið of stórt til að haldast heilt
Fyrir
Eftir
RAW-framköllun
Forsýn myndavélar
Frumrit
Breyting
Ekki tókst að búa til myndbandið.
Myndband stöðvað.
Of stórt til að kóða á þessu tæki.
Myndirnar voru ekki tilbúnar.
Breyttu þessari mynd fyrst.

✎ Eigin uppsetning
Færðu og breyttu stærð rammanna sjálf/ur
Lokið
Ljúka við að breyta uppsetningu
Bæta við ramma
Bæta við tómum ramma
Fjarlægja ramma
Fjarlægja valda rammann
Rammi {n}
Draga færir · horn breytir stærð · örvar ýta
Breyta stærð ramma {n}
Smellt á sinn stað
Vista uppsetningu
Geyma þessa uppsetningu til síðar
Heiti uppsetningar
Mínar uppsetningar
Nota {name}
Eyða {name}
{name} vistað.
Gefðu uppsetningunni heiti.
Of margar vistaðar uppsetningar.
Bættu fyrst við ramma.
Hallandi rammar voru réttir af.
Skáskurðir urðu að venjulegum römmum.

Sniðmát
Fjórar árstíðir, sami staður
Ein dagsett mynd fyrir hverja árstíð
Fjórar á víxl (samfélagsmiðlar)
Tveir hliðraðir dálkar í sikksakk
Fyrir og eftir
Tveir rammar hlið við hlið
{count} árstíðir án dagsettrar myndar.
{count} ódagsettar myndir bíða þín.

Litur…
Hvaða litur sem er
Úr myndum
Litur tekinn úr myndunum þínum
Mynd…
Ein af myndunum þínum, óskýr
Hrein hvít síða
Hrein svört síða
Hvaða mynd á að gera óskýra

Vista sem
JPEG fyrir miðla
Eitt JPEG af síðunni í fullri stærð
PDF-myndabók
Prenttilbúið PDF, myndir aldrei endursniðnar
300 ppi, prenttilbúið
Prentstærð
Stærð prentuðu síðunnar
A4
A3
3 mm blæði
Aukabrún til að skera eftir prentun
⚠ {count} rammar undir 300 ppi
Hver rammi hefur 300 ppi eða meira
Dílar ekki þekktir enn
Vista PDF · {size}
Ekki vistað: rammi yrði stækkaður.
PDF-skjalið getur ekki enn prentað snúna eða mótaða ramma né myndatexta: vistaðu síðuna sem JPEG.
Myndband vistað. Frumrit ósnert.
Endurstilla sjálfgildi
`,
  cy: `
Fideo
Fideo
Arddull
Chwyddo at y gwrthrych
Chwyddo i mewn
Gwthio i mewn yn araf, wedi'i fframio ar y gwrthrych
Chwyddo allan o'r gwrthrych
Chwyddo allan
Dechrau'n agos, datgelu'r olygfa
Cyn ac ar ôl
Cyn/ar ôl
Sychu neu bylu i'ch golygiad
RAW yn erbyn Golygiad
Yn syth o'r synhwyrydd, yna wedi'i orffen
Rhagolwg camera yma, nid datgodiad RAW
Nid RAW: dangosir y gwreiddiol
Sioe sleidiau o'ch dewis
Sioe sleidiau
Y gorau o'r sesiwn
Trawsnewid
Sychu
Pylu
Ffrâm gychwyn
Llusgwch y blychau
Blwch cychwyn
Blwch diwedd
Llusgo neu saethau'n symud · + a − yn newid maint
Ailosod blychau
Rhagolwg · {shape}
Chwarae'r rhagolwg
Oedi'r rhagolwg
Llinell amser
{at} / {total} e
Fformat
Gwneud fideo {shape}
Hyd
Pa mor hir mae'r fideo'n rhedeg
{n} e
Symudiad
Tawel
Symudiad araf, tyner
Bywiog
Symudiad cyflymach, mwy bywiog
Rhesi troshaen ar y diwedd
Mae'ch rhesi troshaen yn ymddangos yn olaf
Dangos ar gynfas y Fformatau hefyd
Yn ychwanegu cerdyn ▶ wrth eich fformatau
Distaw · ychwanegwch gerddoriaeth wrth bostio
MP4 distaw · ychwanegwch gerddoriaeth wrth bostio
Cadw'r fideo · {width} × {height}
Cadw'r fideo
Yn gwneud MP4 distaw yn Tasgau
Gwirio cymorth fideo
Ni all y porwr hwn wneud fideos MP4 yma.
Fideo wedi dechrau. Mae'r cynnydd yn Tasgau.
Fideo · {name}
Fideo · {shape} · {seconds} e
Agor y tab Fideo
Fideo
Chwyddo'n gyfyngedig: dim digon o bicseli
Ychydig o le i chwyddo yn y llun hwn
Fideo llai: mae gan y llun lai o bicseli
Dim gwrthrych sicr: yn chwyddo i'r canol
Llai o symud: pylu tyner yn unig
Gwrthrych rhy fawr i'w gadw'n gyfan
Cyn
Ar ôl
Datgodiad RAW
Rhagolwg camera
Gwreiddiol
Golygiad
Methu gwneud y fideo.
Fideo wedi'i stopio.
Rhy fawr i'w amgodio ar y ddyfais hon.
Nid oedd y lluniau'n barod.
Golygwch y llun hwn yn gyntaf.

✎ Cynllun eich hun
Symudwch a newidiwch faint y fframiau eich hun
Gorffen
Gorffen newid y cynllun
Ychwanegu ffrâm
Ychwanegu ffrâm wag
Tynnu ffrâm
Tynnu'r ffrâm a ddewiswyd
Ffrâm {n}
Llusgo'n symud · cornel yn newid maint · saethau'n gwthio
Newid maint ffrâm {n}
Wedi'i alinio
Cadw'r cynllun
Cadw'r cynllun hwn i'w ddefnyddio eto
Enw'r cynllun
Fy nghynlluniau
Defnyddio {name}
Dileu {name}
Wedi cadw {name}.
Rhowch enw i'r cynllun.
Gormod o gynlluniau wedi'u cadw.
Ychwanegwch ffrâm yn gyntaf.
Sythwyd fframiau ar ogwydd.
Daeth toriadau ar ongl yn fframiau plaen.

Templedi
Pedwar tymor, yr un lle
Un dewis â dyddiad ar gyfer pob tymor
Pedwar igam-ogam (cymdeithasol)
Dwy golofn wedi'u gwrthbwyso
Cyn ac ar ôl
Dwy ffrâm ochr yn ochr
{count} tymor heb lun â dyddiad.
{count} dewis heb ddyddiad ar ôl i chi.

Lliw…
Unrhyw liw a fynnwch
O'r lluniau
Lliw wedi'i godi o'ch lluniau
Llun…
Un o'ch lluniau, wedi'i niwlio
Tudalen wen blaen
Tudalen ddu blaen
Pa lun i'w niwlio

Cadw fel
JPEG cymdeithasol
Un JPEG maint llawn o'r dudalen
Llyfr lluniau PDF
PDF yn barod i'w argraffu, lluniau byth yn cael eu hailsamplu
300 ppi, yn barod i'w argraffu
Maint argraffu
Maint y dudalen wedi'i hargraffu
A4
A3
Gwaedu 3 mm
Ymyl ychwanegol i'w thorri ar ôl argraffu
⚠ {count} ffrâm o dan 300 ppi
Mae gan bob ffrâm 300 ppi neu fwy
Picseli heb eu gwybod eto
Cadw PDF · {size}
Heb ei gadw: byddai ffrâm yn cael ei chwyddo.
Ni all y PDF argraffu fframiau wedi'u troi neu eu siapio na chapsiwn eto: cadwch y dudalen hon fel JPEG.
Fideo wedi'i gadw. Y gwreiddiolion heb eu cyffwrdd.
Ailosod i’r rhagosodiadau
`,
  ga: `
Físeán
Físeán
Stíl
Zúmáil chuig an ábhar
Zúmáil isteach
Brú isteach go mall, frámaithe ar an ábhar
Zúmáil amach ón ábhar
Zúmáil amach
Tosaigh gar, nocht an radharc
Roimh agus ina dhiaidh
Roimh/ina dhiaidh
Glanadh nó traschéimniú chuig d'eagarthóireacht
RAW i gcoinne Eagarthóireachta
Díreach ón mbrathadóir, ansin críochnaithe
Réamhamharc ceamara anseo, ní díchódú RAW
Ní RAW é: taispeántar an bunleagan
Taispeántas sleamhnán de do roghanna
Taispeántas sleamhnán
An chuid is fearr den seisiún
Trasdul
Glanadh
Traschéimniú
Fráma tosaigh
Tarraing na boscaí
Bosca tosaigh
Bosca deiridh
Tarraing nó saigheada a bhogann · + agus − a athraíonn méid
Athshocraigh na boscaí
Réamhamharc · {shape}
Seinn an réamhamharc
Cuir an réamhamharc ar sos
Amlíne
{at} / {total} s
Formáid
Déan físeán {shape}
Fad
Cé chomh fada is a ritheann an físeán
{n} s
Gluaiseacht
Socair
Gluaiseacht mhall, chiúin
Bríomhar
Gluaiseacht níos tapúla, níos bríomhaire
Sraitheanna forleagain ag an deireadh
Tagann do shraitheanna forleagain ar deireadh
Taispeáin ar chanbhás na bhFormáidí freisin
Cuireann sé cárta ▶ in aice le do fhormáidí
Ciúin · cuir ceol leis agus tú ag postáil
MP4 ciúin · cuir ceol leis agus tú ag postáil
Sábháil físeán · {width} × {height}
Sábháil físeán
Déanann sé MP4 ciúin i Jabanna
Tacaíocht físe á seiceáil
Ní féidir leis an mbrabhsálaí seo físeáin MP4 a dhéanamh anseo.
Físeán tosaithe. Tá an dul chun cinn i Jabanna.
Físeán · {name}
Físeán · {shape} · {seconds} s
Oscail an cluaisín Físeán
Físeán
Zúmáil teoranta: níl go leor picteilíní
Is beag spás le zúmáil sa ghrianghraf seo
Físeán níos lú: tá níos lú picteilíní sa ghrianghraf
Ábhar éiginnte: zúmálann chuig an lár
Níos lú gluaiseachta: traschéimniú séimh amháin
Ábhar rómhór le coinneáil iomlán
Roimh
Ina dhiaidh
Díchódú RAW
Réamhamharc ceamara
Bunleagan
Eagarthóireacht
Níorbh fhéidir an físeán a dhéanamh.
Físeán stoptha.
Rómhór le hionchódú ar an ngléas seo.
Ní raibh na pictiúir réidh.
Cuir eagar ar an ngrianghraf seo ar dtús.

✎ Leagan amach féin
Bog agus athraigh méid na bhfrámaí tú féin
Déanta
Críochnaigh an leagan amach a athrú
Cuir fráma leis
Cuir fráma folamh leis
Bain fráma
Bain an fráma roghnaithe
Fráma {n}
Tarraingt a bhogann · cúinne a athraíonn méid · saigheada a bhrúnn
Athraigh méid fráma {n}
Greamaithe
Sábháil leagan amach
Coinnigh an leagan amach seo le húsáid arís
Ainm an leagain amach
Mo leaganacha amach
Úsáid {name}
Scrios {name}
{name} sábháilte.
Tabhair ainm don leagan amach.
An iomarca leaganacha amach sábháilte.
Cuir fráma leis ar dtús.
Díríodh frámaí claonta.
Rinneadh frámaí simplí de ghearrthacha uilleacha.

Teimpléid
Ceithre shéasúr, an áit chéanna
Rogha dhátaithe amháin do gach séasúr
Ceithre ar fhiarlaoid (sóisialta)
Dhá cholún fhritháirithe i bhfiarlaoid
Roimh agus ina dhiaidh
Dhá fhráma taobh le taobh
{count} séasúr gan grianghraf dátaithe.
{count} rogha gan dáta fágtha duit.

Dath…
Dath ar bith is mian leat
Ó ghrianghraif
Dath bainte as do ghrianghraif
Grianghraf…
Ceann de do ghrianghraif, doiléirithe
Leathanach bán simplí
Leathanach dubh simplí
Cén grianghraf le doiléiriú

Sábháil mar
JPEG sóisialta
JPEG lánmhéide amháin den leathanach
Leabhar grianghraf PDF
PDF réidh le priontáil, grianghraif riamh athshamplaithe
300 ppi, réidh le priontáil
Méid priontála
Méid an leathanaigh phriontáilte
A4
A3
Fuiliú 3 mm
Imeall breise le baint tar éis priontála
⚠ {count} fráma faoi 300 ppi
Tá 300 ppi nó níos mó i ngach fráma
Picteilíní nach eol fós
Sábháil PDF · {size}
Níor sábháladh: mhéadófaí fráma.
Ní féidir leis an PDF frámaí casta nó múnlaithe ná fotheideal a phriontáil fós: sábháil an leathanach seo mar JPEG.
Físeán sábháilte. Na bunleaganacha gan teagmháil.
Athshocraigh go réamhshocruithe
`,
  gd: `
Bhidio
Bhidio
Stoidhle
Sùm chun a' chuspair
Sùm a-steach
Putadh slaodach a-steach, air a' chuspair
Sùm a-mach on chuspair
Sùm a-mach
Tòisich faisg, nochd an sealladh
Roimhe is às a dhèidh
Roimhe/às a dhèidh
Suathadh no crìonadh gu do dheasachadh
RAW an aghaidh deasachaidh
Dìreach on mhothaichear, an uair sin deiseil
Ro-shealladh a' chamara an-seo, chan e RAW
Chan e RAW: tha an tùsail ga shealltainn
Taisbeanadh shleamhnag de do roghainnean
Taisbeanadh
An rud as fheàrr on t-seisean
Gluasad
Suathadh
Crìonadh
Frèam tòiseachaidh
Slaod na bogsaichean
Bogsa tòiseachaidh
Bogsa crìochnachaidh
Slaod no saighdean a' gluasad · + is − a' meudachadh
Ath-shuidhich na bogsaichean
Ro-shealladh · {shape}
Cluich an ro-shealladh
Cuir an ro-shealladh na stad
Loidhne-ama
{at} / {total} d
Fòrmat
Dèan bhidio {shape}
Faid
Dè cho fada 's a tha a' bhidio
{n} d
Gluasad
Ciùin
Gluasad slaodach, socair
Beòthail
Gluasad nas luaithe, nas beòthaile
Sreathan tar-chòmhdachaidh aig an deireadh
Nochdaidh na sreathan agad mu dheireadh
Seall air canabhas nam fòrmatan cuideachd
Cuiridh e cairt ▶ ri taobh nam fòrmatan
Sàmhach · cuir ceòl ris nuair a phostas tu
MP4 sàmhach · cuir ceòl ris nuair a phostas tu
Sàbhail a' bhidio · {width} × {height}
Sàbhail a' bhidio
Nì e MP4 sàmhach ann an Obraichean
A' sgrùdadh taic bhidio
Chan urrainn don bhrabhsair seo bhidiothan MP4 a dhèanamh an-seo.
Thòisich a' bhidio. Tha an t-adhartas ann an Obraichean.
Bhidio · {name}
Bhidio · {shape} · {seconds} d
Fosgail an taba Bhidio
Bhidio
Sùm cuingichte: chan eil piogsailean gu leòr
Glè bheag a rùm airson sùm san dealbh seo
Bhidio nas lugha: tha nas lugha de phiogsailean san dealbh
Cuspair mì-chinnteach: sùm chun a' mheadhain
Nas lugha de ghluasad: crìonadh socair a-mhàin
Cuspair ro mhòr airson a chumail slàn
Roimhe
Às a dhèidh
Dì-chòdachadh RAW
Ro-shealladh a' chamara
Tùsail
Deasachadh
Cha b' urrainn dhuinn a' bhidio a dhèanamh.
Chaidh a' bhidio a stad.
Ro mhòr airson a chòdachadh air an uidheam seo.
Cha robh na dealbhan deiseil.
Deasaich an dealbh seo an toiseach.

✎ Co-dhealbhachd fhèin
Gluais is atharraich meud nam frèam thu fhèin
Deiseil
Crìochnaich atharrachadh na co-dhealbhachd
Cuir frèam ris
Cuir frèam falamh ris
Thoir air falbh frèam
Thoir air falbh am frèam a thagh thu
Frèam {n}
Slaodadh a' gluasad · oisean a' meudachadh · saighdean a' putadh
Atharraich meud frèam {n}
Air a ghlasadh
Sàbhail co-dhealbhachd
Cùm a' cho-dhealbhachd seo airson a-rithist
Ainm na co-dhealbhachd
Mo cho-dhealbhachdan
Cleachd {name}
Sguab às {name}
Chaidh {name} a shàbhaladh.
Thoir ainm don cho-dhealbhachd.
Cus cho-dhealbhachdan air an sàbhaladh.
Cuir frèam ris an toiseach.
Chaidh frèaman claon a dhìreachadh.
Chaidh gearraidhean claon nam frèaman sìmplidh.

Teamplaidean
Ceithir ràithean, an aon àite
Aon roghainn le ceann-là gach ràithe
Ceithir an ìre (sòisealta)
Dà cholbh air an gluasad ann an sig-sag
Roimhe is às a dhèidh
Dà fhrèam taobh ri taobh
{count} ràithean gun dealbh le ceann-là.
{count} roghainnean gun cheann-là air am fàgail dhut.

Dath…
Dath sam bith
O na dealbhan
Dath air a thoirt o na dealbhan agad
Dealbh…
Fear de na dealbhan agad, sgleòthte
Duilleag gheal shìmplidh
Duilleag dhubh shìmplidh
Dè an dealbh a ghabhas sgleòthadh

Sàbhail mar
JPEG sòisealta
Aon JPEG làn-mheud den duilleag
Leabhar dhealbhan PDF
PDF deiseil airson clò-bhualadh, dealbhan gun ath-shamplachadh
300 ppi, deiseil airson clò-bhualadh
Meud clò-bhualaidh
Meud na duilleige clò-bhuailte
A4
A3
Sileadh 3 mm
Oir a bharrachd airson gearradh às dèidh clò-bhualadh
⚠ {count} frèaman fo 300 ppi
Tha 300 ppi no barrachd aig gach frèam
Piogsailean nach aithne fhathast
Sàbhail PDF · {size}
Cha deach a shàbhaladh: rachadh frèam a mheudachadh.
Chan urrainn don PDF frèaman air an tionndadh no air an cumadh no fo-thiotal a chlò-bhualadh fhathast: sàbhail an duilleag seo mar JPEG.
Bhidio air a shàbhaladh. Na tùsail gun bhuntainn.
Till gu na bun-roghainnean
`,
};

export const shareVideoDrafts: FragmentDrafts<Words> = Object.fromEntries(
  (Object.keys(SHARE_VIDEO_DRAFT_TEXT) as DraftLanguage[]).map((code) => [code, words(SHARE_VIDEO_DRAFT_TEXT[code])]),
) as FragmentDrafts<Words>;
