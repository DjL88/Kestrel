import type { FragmentDrafts } from './source';
import type { cloudAnalyse } from './cloudAnalyse';

/**
 * Drafts of the cloud analysis words (`cloudAnalyse.ts`) in every full language. DRAFT: written for meaning, without a
 * native speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is.
 */
export const cloudAnalyseDrafts: FragmentDrafts<typeof cloudAnalyse> = {
  cy: {
    analyseStart: "Dadansoddi lluniau yn y cwmwl…",
    analyseConfirm: "Anfon rhagolwg bach pob llun (1024 picsel ar y mwyaf, byth y gwreiddiol) i {host}, fel bod gwrthrychau, labeli ac amlinellau'n cael eu canfod yn gynt? Dim ond y canlyniadau sy'n dod yn ôl, ac nid yw'r gwasanaeth yn cadw dim. Fe'i defnyddir dim ond pan amcangyfrifir ei fod yn gynt, a dim ond ar gyfer modelau sydd ymlaen yn Modelau.",
    analyseYes: "Dadansoddi yn y cwmwl", analyseOn: "Yn dadansoddi yn y cwmwl ar gyfer y ffenestr hon, pan fo hynny'n gynt.",
    analyseStop: "Peidio â dadansoddi yn y cwmwl", analysedCloud: "Dadansoddwyd yn y cwmwl", analysedDevice: "Dadansoddwyd ar y ddyfais hon",
    analysedBoth: "Dadansoddwyd yn rhannol yn y cwmwl, yn rhannol ar y ddyfais hon",
  },
  gd: {
    analyseStart: "Dèan sgrùdadh air dealbhan san neul…",
    analyseConfirm: "An cuir thu ro-shealladh beag de gach dealbh (1024 piogsail aig a' char as motha, chan ann an tè thùsail idir) gu {host}, airson cuspairean, leubailean is oirean a lorg nas luaithe? Cha till ach na toraidhean, 's cha chùm an t-seirbheis càil. Cha tèid a chleachdadh ach nuair a thathar an dùil gum bi e nas luaithe, 's dìreach airson modailean a tha air ann am Modailean.",
    analyseYes: "Dèan sgrùdadh san neul", analyseOn: "A' sgrùdadh san neul airson na h-uinneige seo, nuair a tha sin nas luaithe.",
    analyseStop: "Sguir de sgrùdadh san neul", analysedCloud: "Air a sgrùdadh san neul", analysedDevice: "Air a sgrùdadh air an uidheam seo",
    analysedBoth: "Air a sgrùdadh pàirt san neul, pàirt air an uidheam seo",
  },
  ga: {
    analyseStart: "Anailís a dhéanamh ar ghrianghraif sa scamall…",
    analyseConfirm: "An réamhamharc beag de gach grianghraf (1024 picteilín ar a mhéad, an bunleagan riamh) a sheoladh chuig {host}, chun ábhair, lipéid agus imlínte a aimsiú níos tapúla? Ní thagann ar ais ach na torthaí, agus ní choinníonn an tseirbhís aon rud. Ní úsáidtear é ach nuair a mheastar é a bheith níos tapúla, agus do mhúnlaí atá casta air i Múnlaí amháin.",
    analyseYes: "Anailís sa scamall", analyseOn: "Anailís sa scamall don fhuinneog seo, nuair is tapúla é.",
    analyseStop: "Stop an anailís sa scamall", analysedCloud: "Anailís déanta sa scamall", analysedDevice: "Anailís déanta ar an ngléas seo",
    analysedBoth: "Anailís déanta go páirteach sa scamall, go páirteach ar an ngléas seo",
  },
  fr: {
    analyseStart: "Analyser les photos dans le cloud…",
    analyseConfirm: "Envoyer le petit aperçu de chaque photo (1024 pixels au plus, jamais l'original) à {host}, pour trouver plus vite sujets, étiquettes et contours ? Seuls les résultats reviennent, et le service ne garde rien. Utilisé seulement s'il est estimé plus rapide, et uniquement pour les modèles activés dans Modèles.",
    analyseYes: "Analyser dans le cloud", analyseOn: "Analyse dans le cloud pour cette fenêtre, quand c'est plus rapide.",
    analyseStop: "Arrêter l'analyse dans le cloud", analysedCloud: "Analysée dans le cloud", analysedDevice: "Analysée sur cet appareil",
    analysedBoth: "Analysée en partie dans le cloud, en partie sur cet appareil",
  },
  de: {
    analyseStart: "Fotos in der Cloud analysieren…",
    analyseConfirm: "Die kleine Vorschau jedes Fotos (höchstens 1024 Pixel, nie das Original) an {host} senden, damit Motive, Bezeichnungen und Umrisse schneller gefunden werden? Nur die Ergebnisse kommen zurück, und der Dienst behält nichts. Nur genutzt, wenn es schneller geschätzt wird, und nur für Modelle, die unter Modelle eingeschaltet sind.",
    analyseYes: "In der Cloud analysieren", analyseOn: "Analyse in der Cloud für dieses Fenster, wenn das schneller ist.",
    analyseStop: "Analyse in der Cloud beenden", analysedCloud: "In der Cloud analysiert", analysedDevice: "Auf diesem Gerät analysiert",
    analysedBoth: "Teils in der Cloud, teils auf diesem Gerät analysiert",
  },
  es: {
    analyseStart: "Analizar fotos en la nube…",
    analyseConfirm: "¿Enviar la vista previa pequeña de cada foto (1024 píxeles como máximo, nunca el original) a {host}, para encontrar antes sujetos, etiquetas y contornos? Solo vuelven los resultados y el servicio no guarda nada. Se usa solo si se estima más rápido, y solo para los modelos activados en Modelos.",
    analyseYes: "Analizar en la nube", analyseOn: "Analizando en la nube en esta ventana, cuando es más rápido.",
    analyseStop: "Dejar de analizar en la nube", analysedCloud: "Analizada en la nube", analysedDevice: "Analizada en este dispositivo",
    analysedBoth: "Analizada en parte en la nube y en parte en este dispositivo",
  },
  nl: {
    analyseStart: "Foto's in de cloud analyseren…",
    analyseConfirm: "Het kleine voorbeeld van elke foto (hooguit 1024 pixels, nooit het origineel) naar {host} sturen, zodat onderwerpen, labels en omtrekken sneller worden gevonden? Alleen de resultaten komen terug, en de dienst bewaart niets. Alleen gebruikt als het sneller wordt geschat, en alleen voor modellen die aanstaan bij Modellen.",
    analyseYes: "Analyseren in de cloud", analyseOn: "Analyse in de cloud voor dit venster, als dat sneller is.",
    analyseStop: "Stoppen met analyseren in de cloud", analysedCloud: "Geanalyseerd in de cloud", analysedDevice: "Geanalyseerd op dit apparaat",
    analysedBoth: "Deels in de cloud, deels op dit apparaat geanalyseerd",
  },
  it: {
    analyseStart: "Analizza le foto nel cloud…",
    analyseConfirm: "Inviare la piccola anteprima di ogni foto (al massimo 1024 pixel, mai l'originale) a {host}, per trovare più in fretta soggetti, etichette e contorni? Tornano solo i risultati e il servizio non conserva nulla. Usato solo se stimato più veloce, e solo per i modelli attivi in Modelli.",
    analyseYes: "Analizza nel cloud", analyseOn: "Analisi nel cloud per questa finestra, quando è più veloce.",
    analyseStop: "Interrompi l'analisi nel cloud", analysedCloud: "Analizzata nel cloud", analysedDevice: "Analizzata su questo dispositivo",
    analysedBoth: "Analizzata in parte nel cloud, in parte su questo dispositivo",
  },
  pt: {
    analyseStart: "Analisar fotos na nuvem…",
    analyseConfirm: "Enviar a pequena pré-visualização de cada foto (no máximo 1024 píxeis, nunca o original) para {host}, para encontrar mais depressa motivos, etiquetas e contornos? Só voltam os resultados, e o serviço não guarda nada. Usado apenas quando se estima ser mais rápido, e só para os modelos ligados em Modelos.",
    analyseYes: "Analisar na nuvem", analyseOn: "A analisar na nuvem nesta janela, quando é mais rápido.",
    analyseStop: "Parar de analisar na nuvem", analysedCloud: "Analisada na nuvem", analysedDevice: "Analisada neste dispositivo",
    analysedBoth: "Analisada em parte na nuvem, em parte neste dispositivo",
  },
  da: {
    analyseStart: "Analysér fotos i skyen…",
    analyseConfirm: "Send den lille forhåndsvisning af hvert foto (højst 1024 pixels, aldrig originalen) til {host}, så motiver, etiketter og omrids findes hurtigere? Kun resultaterne kommer tilbage, og tjenesten gemmer intet. Bruges kun, når det skønnes hurtigere, og kun for modeller, der er slået til under Modeller.",
    analyseYes: "Analysér i skyen", analyseOn: "Analyserer i skyen i dette vindue, når det er hurtigere.",
    analyseStop: "Stop analyse i skyen", analysedCloud: "Analyseret i skyen", analysedDevice: "Analyseret på denne enhed",
    analysedBoth: "Analyseret delvis i skyen, delvis på denne enhed",
  },
  sv: {
    analyseStart: "Analysera foton i molnet…",
    analyseConfirm: "Skicka den lilla förhandsvisningen av varje foto (högst 1024 pixlar, aldrig originalet) till {host}, så att motiv, etiketter och konturer hittas snabbare? Bara resultaten kommer tillbaka, och tjänsten sparar ingenting. Används bara när det beräknas gå snabbare, och bara för modeller som är påslagna under Modeller.",
    analyseYes: "Analysera i molnet", analyseOn: "Analyserar i molnet i det här fönstret, när det går snabbare.",
    analyseStop: "Sluta analysera i molnet", analysedCloud: "Analyserad i molnet", analysedDevice: "Analyserad på den här enheten",
    analysedBoth: "Analyserad delvis i molnet, delvis på den här enheten",
  },
  nb: {
    analyseStart: "Analyser bilder i skyen…",
    analyseConfirm: "Sende den lille forhåndsvisningen av hvert bilde (høyst 1024 piksler, aldri originalen) til {host}, så motiver, etiketter og omriss blir funnet raskere? Bare resultatene kommer tilbake, og tjenesten lagrer ingenting. Brukes bare når det anslås å gå raskere, og bare for modeller som er slått på under Modeller.",
    analyseYes: "Analyser i skyen", analyseOn: "Analyserer i skyen i dette vinduet, når det går raskere.",
    analyseStop: "Slutt å analysere i skyen", analysedCloud: "Analysert i skyen", analysedDevice: "Analysert på denne enheten",
    analysedBoth: "Analysert delvis i skyen, delvis på denne enheten",
  },
  fi: {
    analyseStart: "Analysoi kuvat pilvessä…",
    analyseConfirm: "Lähetetäänkö kunkin kuvan pieni esikatselu (enintään 1024 pikseliä, ei koskaan alkuperäistä) palveluun {host}, jotta kohteet, tunnisteet ja ääriviivat löytyvät nopeammin? Vain tulokset palaavat, eikä palvelu säilytä mitään. Käytetään vain, kun sen arvioidaan olevan nopeampi, ja vain malleille, jotka on otettu käyttöön kohdassa Mallit.",
    analyseYes: "Analysoi pilvessä", analyseOn: "Analysoidaan pilvessä tässä ikkunassa, kun se on nopeampaa.",
    analyseStop: "Lopeta analysointi pilvessä", analysedCloud: "Analysoitu pilvessä", analysedDevice: "Analysoitu tällä laitteella",
    analysedBoth: "Analysoitu osin pilvessä, osin tällä laitteella",
  },
  is: {
    analyseStart: "Greina myndir í skýinu…",
    analyseConfirm: "Senda litlu forskoðun hverrar myndar (í mesta lagi 1024 dílar, aldrei frumritið) til {host}, svo viðfangsefni, merki og útlínur finnist hraðar? Aðeins niðurstöðurnar koma til baka og þjónustan geymir ekkert. Aðeins notað þegar áætlað er að það sé hraðara, og aðeins fyrir líkön sem kveikt er á í Líkön.",
    analyseYes: "Greina í skýinu", analyseOn: "Greint í skýinu fyrir þennan glugga, þegar það er hraðara.",
    analyseStop: "Hætta að greina í skýinu", analysedCloud: "Greint í skýinu", analysedDevice: "Greint í þessu tæki",
    analysedBoth: "Greint að hluta í skýinu, að hluta í þessu tæki",
  },
};
