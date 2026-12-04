import type { FragmentDrafts } from './source';
import type { explainEdit } from './explainEdit';

/** Drafts of the explain-the-edit words (`explainEdit.ts`). DRAFT: written for meaning, without a native speaker's check. Keep every {placeholder}. */
export const explainEditDrafts: FragmentDrafts<typeof explainEdit> = {
  cy: {
    explainSubjectDark: "Pam: mae'r gwrthrych tua {stops} stop o dan lwyd canol. Mae Datguddiad {amount} yn ei godi heb glipio mwy o'r llun.",
    explainSubjectClipped: "Pam: mae {share} o'r gwrthrych yn wyn pur. Mae Uchafbwyntiau {amount} yn tywyllu'r mannau disgleiriaf; efallai na ddaw gwyn pur yn y ffeil yn ôl.",
    explainHighlights: "Pam: mae {share} o'r llun yn wyn pur. Mae Uchafbwyntiau {amount} yn tywyllu'r mannau disgleiriaf; efallai na ddaw gwyn pur yn y ffeil yn ôl.",
    explainShadows: "Pam: mae {share} o'r llun yn ddu pur. Mae Cysgodion {amount} yn codi'r mannau tywyllaf; efallai na ddaw du pur yn y ffeil yn ôl.",
    explainApply: "Rhoi {control} {amount} ar waith",
  },
  gd: {
    explainSubjectDark: "Carson: tha an cuspair mu {stops} stad fo liath meadhanach. Togaidh Nochdadh {amount} e gun tuilleadh dhen dealbh a ghearradh.",
    explainSubjectClipped: "Carson: tha {share} dhen chuspair geal glan. Ìslichidh Soillsean {amount} na pàirtean as soilleire; is dòcha nach till geal glan san fhaidhle.",
    explainHighlights: "Carson: tha {share} dhen dealbh geal glan. Ìslichidh Soillsean {amount} na pàirtean as soilleire; is dòcha nach till geal glan san fhaidhle.",
    explainShadows: "Carson: tha {share} dhen dealbh dubh glan. Togaidh Sgàilean {amount} na pàirtean as dorcha; is dòcha nach till dubh glan san fhaidhle.",
    explainApply: "Cuir {control} {amount} an sàs",
  },
  ga: {
    explainSubjectDark: "Cén fáth: tá an t-ábhar thart ar {stops} stad faoi bhun liath meánach. Ardaíonn Nochtadh {amount} é gan níos mó den phictiúr a ghearradh.",
    explainSubjectClipped: "Cén fáth: tá {share} den ábhar bán glan. Íslíonn Buaicphointí {amount} na limistéir is gile; seans nach dtiocfaidh bán glan sa chomhad ar ais.",
    explainHighlights: "Cén fáth: tá {share} den phictiúr bán glan. Íslíonn Buaicphointí {amount} na limistéir is gile; seans nach dtiocfaidh bán glan sa chomhad ar ais.",
    explainShadows: "Cén fáth: tá {share} den phictiúr dubh glan. Ardaíonn Scáthanna {amount} na limistéir is dorcha; seans nach dtiocfaidh dubh glan sa chomhad ar ais.",
    explainApply: "Cuir {control} {amount} i bhfeidhm",
  },
  fr: {
    explainSubjectDark: "Pourquoi : le sujet mesure environ {stops} IL sous le gris moyen. Exposition {amount} l'éclaircit sans écrêter davantage l'image.",
    explainSubjectClipped: "Pourquoi : {share} du sujet est blanc pur. Hautes lumières {amount} assombrit les zones les plus claires ; le blanc pur du fichier peut ne pas revenir.",
    explainHighlights: "Pourquoi : {share} de l'image est blanc pur. Hautes lumières {amount} assombrit les zones les plus claires ; le blanc pur du fichier peut ne pas revenir.",
    explainShadows: "Pourquoi : {share} de l'image est noir pur. Ombres {amount} éclaircit les zones les plus sombres ; le noir pur du fichier peut ne pas revenir.",
    explainApply: "Appliquer {control} {amount}",
  },
  de: {
    explainSubjectDark: "Warum: Das Motiv liegt etwa {stops} Blenden unter Mittelgrau. Belichtung {amount} hellt es auf, ohne mehr vom Bild zu beschneiden.",
    explainSubjectClipped: "Warum: {share} des Motivs ist reinweiß. Lichter {amount} dunkelt die hellsten Bereiche ab; Reinweiß in der Datei kommt eventuell nicht zurück.",
    explainHighlights: "Warum: {share} des Bildes ist reinweiß. Lichter {amount} dunkelt die hellsten Bereiche ab; Reinweiß in der Datei kommt eventuell nicht zurück.",
    explainShadows: "Warum: {share} des Bildes ist reinschwarz. Tiefen {amount} hellt die dunkelsten Bereiche auf; Reinschwarz in der Datei kommt eventuell nicht zurück.",
    explainApply: "{control} {amount} anwenden",
  },
  es: {
    explainSubjectDark: "Por qué: el sujeto mide unos {stops} pasos por debajo del gris medio. Exposición {amount} lo aclara sin recortar más la imagen.",
    explainSubjectClipped: "Por qué: {share} del sujeto es blanco puro. Iluminaciones {amount} oscurece las zonas más claras; el blanco puro del archivo puede no volver.",
    explainHighlights: "Por qué: {share} de la imagen es blanco puro. Iluminaciones {amount} oscurece las zonas más claras; el blanco puro del archivo puede no volver.",
    explainShadows: "Por qué: {share} de la imagen es negro puro. Sombras {amount} aclara las zonas más oscuras; el negro puro del archivo puede no volver.",
    explainApply: "Aplicar {control} {amount}",
  },
  nl: {
    explainSubjectDark: "Waarom: het onderwerp meet ongeveer {stops} stops onder middengrijs. Belichting {amount} maakt het lichter zonder meer van de foto af te kappen.",
    explainSubjectClipped: "Waarom: {share} van het onderwerp is zuiver wit. Hooglichten {amount} tempert de lichtste delen; zuiver wit in het bestand komt misschien niet terug.",
    explainHighlights: "Waarom: {share} van de foto is zuiver wit. Hooglichten {amount} tempert de lichtste delen; zuiver wit in het bestand komt misschien niet terug.",
    explainShadows: "Waarom: {share} van de foto is zuiver zwart. Schaduwen {amount} licht de donkerste delen op; zuiver zwart in het bestand komt misschien niet terug.",
    explainApply: "{control} {amount} toepassen",
  },
  it: {
    explainSubjectDark: "Perché: il soggetto misura circa {stops} stop sotto il grigio medio. Esposizione {amount} lo schiarisce senza bruciare altre parti dell'immagine.",
    explainSubjectClipped: "Perché: {share} del soggetto è bianco puro. Luci {amount} attenua le zone più chiare; il bianco puro nel file potrebbe non tornare.",
    explainHighlights: "Perché: {share} dell'immagine è bianco puro. Luci {amount} attenua le zone più chiare; il bianco puro nel file potrebbe non tornare.",
    explainShadows: "Perché: {share} dell'immagine è nero puro. Ombre {amount} schiarisce le zone più scure; il nero puro nel file potrebbe non tornare.",
    explainApply: "Applica {control} {amount}",
  },
  pt: {
    explainSubjectDark: "Porquê: o motivo mede cerca de {stops} stops abaixo do cinzento médio. Exposição {amount} clareia-o sem cortar mais a imagem.",
    explainSubjectClipped: "Porquê: {share} do motivo é branco puro. Realces {amount} escurece as zonas mais claras; o branco puro no ficheiro pode não voltar.",
    explainHighlights: "Porquê: {share} da imagem é branco puro. Realces {amount} escurece as zonas mais claras; o branco puro no ficheiro pode não voltar.",
    explainShadows: "Porquê: {share} da imagem é preto puro. Sombras {amount} clareia as zonas mais escuras; o preto puro no ficheiro pode não voltar.",
    explainApply: "Aplicar {control} {amount}",
  },
  da: {
    explainSubjectDark: "Hvorfor: motivet måler omkring {stops} trin under mellemgrå. Eksponering {amount} lysner det uden at klippe mere af billedet.",
    explainSubjectClipped: "Hvorfor: {share} af motivet er helt hvidt. Højlys {amount} dæmper de lyseste områder; helt hvidt i filen kommer måske ikke tilbage.",
    explainHighlights: "Hvorfor: {share} af billedet er helt hvidt. Højlys {amount} dæmper de lyseste områder; helt hvidt i filen kommer måske ikke tilbage.",
    explainShadows: "Hvorfor: {share} af billedet er helt sort. Skygger {amount} lysner de mørkeste områder; helt sort i filen kommer måske ikke tilbage.",
    explainApply: "Anvend {control} {amount}",
  },
  sv: {
    explainSubjectDark: "Varför: motivet mäter cirka {stops} steg under mellangrått. Exponering {amount} ljusar upp det utan att klippa mer av bilden.",
    explainSubjectClipped: "Varför: {share} av motivet är helt vitt. Högdagrar {amount} dämpar de ljusaste delarna; helt vitt i filen kanske inte kommer tillbaka.",
    explainHighlights: "Varför: {share} av bilden är helt vitt. Högdagrar {amount} dämpar de ljusaste delarna; helt vitt i filen kanske inte kommer tillbaka.",
    explainShadows: "Varför: {share} av bilden är helt svart. Skuggor {amount} ljusar upp de mörkaste delarna; helt svart i filen kanske inte kommer tillbaka.",
    explainApply: "Använd {control} {amount}",
  },
  nb: {
    explainSubjectDark: "Hvorfor: motivet måler omtrent {stops} trinn under mellomgrått. Eksponering {amount} lysner det uten å klippe mer av bildet.",
    explainSubjectClipped: "Hvorfor: {share} av motivet er helt hvitt. Høylys {amount} demper de lyseste områdene; helt hvitt i filen kommer kanskje ikke tilbake.",
    explainHighlights: "Hvorfor: {share} av bildet er helt hvitt. Høylys {amount} demper de lyseste områdene; helt hvitt i filen kommer kanskje ikke tilbake.",
    explainShadows: "Hvorfor: {share} av bildet er helt svart. Skygger {amount} lysner de mørkeste områdene; helt svart i filen kommer kanskje ikke tilbake.",
    explainApply: "Bruk {control} {amount}",
  },
  fi: {
    explainSubjectDark: "Miksi: kohde on noin {stops} aukkoa keskiharmaan alapuolella. Valotus {amount} vaalentaa sitä leikkaamatta kuvaa enempää.",
    explainSubjectClipped: "Miksi: {share} kohteesta on puhdasta valkoista. Kirkkaat sävyt {amount} tummentaa kirkkaimpia alueita; tiedoston puhdas valkoinen ei ehkä palaa.",
    explainHighlights: "Miksi: {share} kuvasta on puhdasta valkoista. Kirkkaat sävyt {amount} tummentaa kirkkaimpia alueita; tiedoston puhdas valkoinen ei ehkä palaa.",
    explainShadows: "Miksi: {share} kuvasta on puhdasta mustaa. Varjot {amount} vaalentaa tummimpia alueita; tiedoston puhdas musta ei ehkä palaa.",
    explainApply: "Käytä {control} {amount}",
  },
  is: {
    explainSubjectDark: "Af hverju: myndefnið mælist um {stops} þrep undir miðgráu. Lýsing {amount} lýsir það án þess að klippa meira af myndinni.",
    explainSubjectClipped: "Af hverju: {share} af myndefninu er hreint hvítt. Ljósir tónar {amount} dempa ljósustu svæðin; hreint hvítt í skránni kemur ef til vill ekki aftur.",
    explainHighlights: "Af hverju: {share} af myndinni er hreint hvítt. Ljósir tónar {amount} dempa ljósustu svæðin; hreint hvítt í skránni kemur ef til vill ekki aftur.",
    explainShadows: "Af hverju: {share} af myndinni er hreint svart. Skuggar {amount} lýsa dekkstu svæðin; hreint svart í skránni kemur ef til vill ekki aftur.",
    explainApply: "Nota {control} {amount}",
  },
};
