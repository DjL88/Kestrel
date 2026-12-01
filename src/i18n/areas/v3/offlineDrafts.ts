import type { FragmentDrafts } from './source';
import type { offline } from './offline';

/**
 * Drafts of the offline words (`offline.ts`) in every full language. DRAFT: written for meaning without a native
 * speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is.
 */
export const offlineDrafts: FragmentDrafts<typeof offline> = {
  cy: {
    offlineSignIn: "Rydych chi all-lein. Mewngofnodwch pan fyddwch wedi cysylltu eto. Mae popeth arall yn gweithio heb gyfrif.",
    offlinePartFailed: "Ni allai’r rhan hon lwytho. Gwiriwch eich cysylltiad, yna rhowch gynnig arall arni.",
    offlineSource: "Rydych chi all-lein. Mewngofnodwch i {name} pan fyddwch wedi cysylltu. Mae lluniau ar y ddyfais hon yn gweithio nawr.",
    offlinePacks: "Rydych chi all-lein. Mae lawrlwythiadau’n aros nes eich bod wedi cysylltu. Mae’r dulliau adeiledig yn gweithio yn y cyfamser.",
    offlineOwnAi: "Rydych chi all-lein, felly ni ellir gofyn i {host}. Mae Auto a phob llithrydd yn dal i weithio yma.",
  },
  gd: {
    offlineSignIn: "Tha thu far loidhne. Clàraich a-steach nuair a bhios ceangal agad a-rithist. Obraichidh a h-uile càil eile gun chunntas.",
    offlinePartFailed: "Cha b’ urrainn dhan phàirt seo luchdadh. Thoir sùil air a’ cheangal agad, an uair sin feuch a-rithist.",
    offlineSource: "Tha thu far loidhne. Clàraich a-steach gu {name} nuair a bhios ceangal agad. Obraichidh dealbhan air an uidheam seo an-dràsta.",
    offlinePacks: "Tha thu far loidhne. Fuirichidh luchdaidhean a-nuas gus am bi ceangal agad. Obraichidh na dòighean togte san eadar-àm.",
    offlineOwnAi: "Tha thu far loidhne, mar sin chan urrainn dhut {host} fhaighneachd. Obraichidh Auto agus gach slaighdear fhathast an-seo.",
  },
  ga: {
    offlineSignIn: "Tá tú as líne. Sínigh isteach nuair a bheidh tú ceangailte arís. Oibríonn gach rud eile gan chuntas.",
    offlinePartFailed: "Níorbh fhéidir an chuid seo a lódáil. Seiceáil do cheangal, ansin bain triail eile as.",
    offlineSource: "Tá tú as líne. Sínigh isteach chuig {name} nuair a bheidh tú ceangailte. Oibríonn grianghraif ar an ngléas seo anois.",
    offlinePacks: "Tá tú as líne. Fanann íoslódálacha go mbeidh tú ceangailte. Oibríonn na modhanna ionsuite idir an dá linn.",
    offlineOwnAi: "Tá tú as líne, mar sin ní féidir {host} a cheistiú. Oibríonn Auto agus gach sleamhnán fós anseo.",
  },
  fr: {
    offlineSignIn: "Vous êtes hors ligne. Connectez-vous quand vous aurez de nouveau une connexion. Tout le reste fonctionne sans compte.",
    offlinePartFailed: "Cette partie n’a pas pu se charger. Vérifiez votre connexion, puis réessayez.",
    offlineSource: "Vous êtes hors ligne. Connectez-vous à {name} quand vous aurez une connexion. Les photos de cet appareil fonctionnent dès maintenant.",
    offlinePacks: "Vous êtes hors ligne. Les téléchargements attendent une connexion. Les méthodes intégrées fonctionnent en attendant.",
    offlineOwnAi: "Vous êtes hors ligne : {host} ne peut pas être interrogé. Auto et tous les curseurs fonctionnent toujours ici.",
  },
  de: {
    offlineSignIn: "Sie sind offline. Melden Sie sich an, sobald Sie wieder verbunden sind. Alles andere funktioniert ohne Konto.",
    offlinePartFailed: "Dieser Teil konnte nicht geladen werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.",
    offlineSource: "Sie sind offline. Melden Sie sich bei {name} an, sobald Sie verbunden sind. Fotos auf diesem Gerät funktionieren jetzt.",
    offlinePacks: "Sie sind offline. Downloads warten, bis Sie verbunden sind. Die eingebauten Methoden funktionieren in der Zwischenzeit.",
    offlineOwnAi: "Sie sind offline, daher kann {host} nicht gefragt werden. Auto und alle Regler funktionieren hier weiterhin.",
  },
  es: {
    offlineSignIn: "No tienes conexión. Inicia sesión cuando vuelvas a estar conectado. Todo lo demás funciona sin cuenta.",
    offlinePartFailed: "Esta parte no se pudo cargar. Comprueba tu conexión y vuelve a intentarlo.",
    offlineSource: "No tienes conexión. Inicia sesión en {name} cuando estés conectado. Las fotos de este dispositivo funcionan ahora.",
    offlinePacks: "No tienes conexión. Las descargas esperan hasta que estés conectado. Mientras tanto, funcionan los métodos integrados.",
    offlineOwnAi: "No tienes conexión, así que no se puede preguntar a {host}. Auto y todos los controles siguen funcionando aquí.",
  },
  nl: {
    offlineSignIn: "Je bent offline. Meld je aan zodra je weer verbinding hebt. Al het andere werkt zonder account.",
    offlinePartFailed: "Dit onderdeel kon niet laden. Controleer je verbinding en probeer het opnieuw.",
    offlineSource: "Je bent offline. Meld je aan bij {name} zodra je verbinding hebt. Foto’s op dit apparaat werken nu.",
    offlinePacks: "Je bent offline. Downloads wachten tot je verbinding hebt. De ingebouwde methoden werken in de tussentijd.",
    offlineOwnAi: "Je bent offline, dus {host} kan niet worden gevraagd. Auto en elke schuifregelaar werken hier nog steeds.",
  },
  it: {
    offlineSignIn: "Sei offline. Accedi quando sarai di nuovo connesso. Tutto il resto funziona senza account.",
    offlinePartFailed: "Questa parte non è stata caricata. Controlla la connessione e riprova.",
    offlineSource: "Sei offline. Accedi a {name} quando sarai connesso. Le foto su questo dispositivo funzionano già.",
    offlinePacks: "Sei offline. I download attendono la connessione. Nel frattempo funzionano i metodi integrati.",
    offlineOwnAi: "Sei offline, quindi non è possibile chiedere a {host}. Auto e tutti i cursori funzionano ancora qui.",
  },
  pt: {
    offlineSignIn: "Está offline. Inicie sessão quando voltar a ter ligação. Tudo o resto funciona sem conta.",
    offlinePartFailed: "Não foi possível carregar esta parte. Verifique a ligação e tente de novo.",
    offlineSource: "Está offline. Inicie sessão em {name} quando tiver ligação. As fotografias neste dispositivo funcionam já.",
    offlinePacks: "Está offline. As transferências esperam até ter ligação. Entretanto, os métodos integrados funcionam.",
    offlineOwnAi: "Está offline, por isso não é possível perguntar a {host}. O Auto e todos os controlos continuam a funcionar aqui.",
  },
  da: {
    offlineSignIn: "Du er offline. Log ind, når du har forbindelse igen. Alt andet virker uden en konto.",
    offlinePartFailed: "Denne del kunne ikke indlæses. Tjek din forbindelse, og prøv igen.",
    offlineSource: "Du er offline. Log ind på {name}, når du har forbindelse. Billeder på denne enhed virker nu.",
    offlinePacks: "Du er offline. Overførsler venter, til du har forbindelse. De indbyggede metoder virker imens.",
    offlineOwnAi: "Du er offline, så {host} kan ikke spørges. Auto og alle skydere virker stadig her.",
  },
  sv: {
    offlineSignIn: "Du är offline. Logga in när du är ansluten igen. Allt annat fungerar utan konto.",
    offlinePartFailed: "Den här delen kunde inte läsas in. Kontrollera anslutningen och försök igen.",
    offlineSource: "Du är offline. Logga in på {name} när du är ansluten. Bilder på den här enheten fungerar nu.",
    offlinePacks: "Du är offline. Nedladdningar väntar tills du är ansluten. De inbyggda metoderna fungerar under tiden.",
    offlineOwnAi: "Du är offline, så {host} kan inte frågas. Auto och alla reglage fungerar fortfarande här.",
  },
  nb: {
    offlineSignIn: "Du er frakoblet. Logg på når du er tilkoblet igjen. Alt annet virker uten konto.",
    offlinePartFailed: "Denne delen kunne ikke lastes inn. Sjekk tilkoblingen, og prøv igjen.",
    offlineSource: "Du er frakoblet. Logg på {name} når du er tilkoblet. Bilder på denne enheten virker nå.",
    offlinePacks: "Du er frakoblet. Nedlastinger venter til du er tilkoblet. De innebygde metodene virker i mellomtiden.",
    offlineOwnAi: "Du er frakoblet, så {host} kan ikke spørres. Auto og alle glidebrytere virker fortsatt her.",
  },
  fi: {
    offlineSignIn: "Olet offline-tilassa. Kirjaudu sisään, kun yhteys palaa. Kaikki muu toimii ilman tiliä.",
    offlinePartFailed: "Tätä osaa ei voitu ladata. Tarkista yhteys ja yritä uudelleen.",
    offlineSource: "Olet offline-tilassa. Kirjaudu palveluun {name}, kun sinulla on yhteys. Tämän laitteen kuvat toimivat nyt.",
    offlinePacks: "Olet offline-tilassa. Lataukset odottavat yhteyttä. Sisäänrakennetut menetelmät toimivat sillä välin.",
    offlineOwnAi: "Olet offline-tilassa, joten palvelulta {host} ei voi kysyä. Auto ja kaikki liukusäätimet toimivat yhä täällä.",
  },
  is: {
    offlineSignIn: "Þú ert ótengd(ur). Skráðu þig inn þegar þú ert aftur með tengingu. Allt annað virkar án aðgangs.",
    offlinePartFailed: "Ekki tókst að hlaða þessum hluta. Athugaðu tenginguna og reyndu aftur.",
    offlineSource: "Þú ert ótengd(ur). Skráðu þig inn á {name} þegar þú ert með tengingu. Myndir á þessu tæki virka núna.",
    offlinePacks: "Þú ert ótengd(ur). Niðurhal bíður þar til þú ert með tengingu. Innbyggðu aðferðirnar virka á meðan.",
    offlineOwnAi: "Þú ert ótengd(ur), svo ekki er hægt að spyrja {host}. Auto og allir sleðar virka enn hér.",
  },
};
