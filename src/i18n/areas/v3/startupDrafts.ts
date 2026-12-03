import type { FragmentDrafts } from './source';
import type { startup } from './startup';

/**
 * Drafts of the startup words (`startup.ts`) in every full language. DRAFT: written for meaning, without a native
 * speaker's check, like the rest of the V3 area. Product names (Safari, Chrome, Edge, Firefox, Software Update on a Mac in
 * its own language) are kept as the system names them.
 */
export const startupDrafts: FragmentDrafts<typeof startup> = {
  fr: {
    engineTooOldTitle: "Une mise à jour est nécessaire",
    engineTooOldApp: "Le moteur web de cet ordinateur est trop ancien pour InFlight. Sur un Mac, installez le dernier Safari depuis Mise à jour de logiciels. Puis rouvrez InFlight.",
    engineTooOldBrowser: "Ce navigateur est trop ancien pour InFlight. Ouvrez-le dans un Safari, Chrome, Edge ou Firefox récent.",
    engineTooOldSafe: "Rien n’a été modifié. Vos photos sont restées telles quelles.",
  },
  de: {
    engineTooOldTitle: "Ein Update ist nötig",
    engineTooOldApp: "Die Web-Engine dieses Computers ist zu alt für InFlight. Installieren Sie auf einem Mac das neueste Safari über die Softwareaktualisierung. Öffnen Sie InFlight dann erneut.",
    engineTooOldBrowser: "Dieser Browser ist zu alt für InFlight. Öffnen Sie es in einem aktuellen Safari, Chrome, Edge oder Firefox.",
    engineTooOldSafe: "Nichts wurde geändert. Ihre Fotos sind unverändert.",
  },
  es: {
    engineTooOldTitle: "Hace falta una actualización",
    engineTooOldApp: "El motor web de este ordenador es demasiado antiguo para InFlight. En un Mac, instala el Safari más reciente desde Actualización de software. Después abre InFlight de nuevo.",
    engineTooOldBrowser: "Este navegador es demasiado antiguo para InFlight. Ábrelo en un Safari, Chrome, Edge o Firefox actual.",
    engineTooOldSafe: "No se ha cambiado nada. Tus fotos siguen como estaban.",
  },
  nl: {
    engineTooOldTitle: "Er is een update nodig",
    engineTooOldApp: "De webengine van deze computer is te oud voor InFlight. Installeer op een Mac de nieuwste Safari via Software-update. Open InFlight daarna opnieuw.",
    engineTooOldBrowser: "Deze browser is te oud voor InFlight. Open het in een actuele Safari, Chrome, Edge of Firefox.",
    engineTooOldSafe: "Er is niets veranderd. Je foto’s zijn zoals ze waren.",
  },
  it: {
    engineTooOldTitle: "Serve un aggiornamento",
    engineTooOldApp: "Il motore web di questo computer è troppo vecchio per InFlight. Su un Mac, installa l’ultimo Safari da Aggiornamento software. Poi riapri InFlight.",
    engineTooOldBrowser: "Questo browser è troppo vecchio per InFlight. Aprilo in un Safari, Chrome, Edge o Firefox recente.",
    engineTooOldSafe: "Non è cambiato nulla. Le tue foto sono come prima.",
  },
  pt: {
    engineTooOldTitle: "É necessária uma atualização",
    engineTooOldApp: "O motor web deste computador é demasiado antigo para o InFlight. Num Mac, instale o Safari mais recente em Atualização de software. Depois abra o InFlight de novo.",
    engineTooOldBrowser: "Este navegador é demasiado antigo para o InFlight. Abra-o num Safari, Chrome, Edge ou Firefox atual.",
    engineTooOldSafe: "Nada foi alterado. As suas fotos estão como estavam.",
  },
  da: {
    engineTooOldTitle: "Der skal en opdatering til",
    engineTooOldApp: "Denne computers webmotor er for gammel til InFlight. På en Mac skal du installere den nyeste Safari fra Softwareopdatering. Åbn derefter InFlight igen.",
    engineTooOldBrowser: "Denne browser er for gammel til InFlight. Åbn det i en aktuel Safari, Chrome, Edge eller Firefox.",
    engineTooOldSafe: "Intet er ændret. Dine fotos er, som de var.",
  },
  sv: {
    engineTooOldTitle: "En uppdatering behövs",
    engineTooOldApp: "Den här datorns webbmotor är för gammal för InFlight. På en Mac installerar du senaste Safari via Programuppdatering. Öppna sedan InFlight igen.",
    engineTooOldBrowser: "Den här webbläsaren är för gammal för InFlight. Öppna det i en aktuell Safari, Chrome, Edge eller Firefox.",
    engineTooOldSafe: "Inget har ändrats. Dina foton är som de var.",
  },
  nb: {
    engineTooOldTitle: "En oppdatering trengs",
    engineTooOldApp: "Nettmotoren på denne datamaskinen er for gammel for InFlight. På en Mac installerer du nyeste Safari fra Programvareoppdatering. Åpne så InFlight igjen.",
    engineTooOldBrowser: "Denne nettleseren er for gammel for InFlight. Åpne det i en oppdatert Safari, Chrome, Edge eller Firefox.",
    engineTooOldSafe: "Ingenting er endret. Bildene dine er som de var.",
  },
  fi: {
    engineTooOldTitle: "Päivitys tarvitaan",
    engineTooOldApp: "Tämän tietokoneen verkkomoottori on liian vanha InFlightille. Asenna Macissa uusin Safari Ohjelmiston päivityksestä. Avaa sitten InFlight uudelleen.",
    engineTooOldBrowser: "Tämä selain on liian vanha InFlightille. Avaa se ajantasaisessa Safarissa, Chromessa, Edgessä tai Firefoxissa.",
    engineTooOldSafe: "Mitään ei muutettu. Kuvasi ovat ennallaan.",
  },
  is: {
    engineTooOldTitle: "Uppfærslu er þörf",
    engineTooOldApp: "Vefvél þessarar tölvu er of gömul fyrir InFlight. Á Mac skaltu setja upp nýjasta Safari úr hugbúnaðaruppfærslu. Opnaðu síðan InFlight aftur.",
    engineTooOldBrowser: "Þessi vafri er of gamall fyrir InFlight. Opnaðu það í nýlegum Safari, Chrome, Edge eða Firefox.",
    engineTooOldSafe: "Engu var breytt. Myndirnar þínar eru eins og þær voru.",
  },
  cy: {
    engineTooOldTitle: "Mae angen diweddariad",
    engineTooOldApp: "Mae peiriant gwe’r cyfrifiadur hwn yn rhy hen i InFlight. Ar Mac, gosodwch y Safari diweddaraf o Software Update. Yna agorwch InFlight eto.",
    engineTooOldBrowser: "Mae’r porwr hwn yn rhy hen i InFlight. Agorwch ef mewn Safari, Chrome, Edge neu Firefox cyfredol.",
    engineTooOldSafe: "Ni newidiwyd dim. Mae eich lluniau fel yr oedden nhw.",
  },
  gd: {
    engineTooOldTitle: "Tha feum air ùrachadh",
    engineTooOldApp: "Tha einnsean-lìn a’ choimpiutair seo ro shean airson InFlight. Air Mac, stàlaich an Safari as ùire o Software Update. An uairsin fosgail InFlight a-rithist.",
    engineTooOldBrowser: "Tha am brabhsair seo ro shean airson InFlight. Fosgail e ann an Safari, Chrome, Edge no Firefox ùr.",
    engineTooOldSafe: "Cha deach dad atharrachadh. Tha na dealbhan agad mar a bha iad.",
  },
  ga: {
    engineTooOldTitle: "Tá nuashonrú de dhíth",
    engineTooOldApp: "Tá inneall gréasáin an ríomhaire seo róshean do InFlight. Ar Mac, suiteáil an Safari is déanaí ó Software Update. Ansin oscail InFlight arís.",
    engineTooOldBrowser: "Tá an brabhsálaí seo róshean do InFlight. Oscail é i Safari, Chrome, Edge nó Firefox reatha.",
    engineTooOldSafe: "Níor athraíodh aon rud. Tá do ghrianghraif mar a bhí siad.",
  },
};
