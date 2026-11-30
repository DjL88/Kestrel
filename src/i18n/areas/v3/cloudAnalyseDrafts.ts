import type { FragmentDrafts } from './source';
import type { cloudAnalyse } from './cloudAnalyse';

/**
 * Drafts of the cloud analysis words (`cloudAnalyse.ts`) in every full language. DRAFT: written for meaning, without a
 * native speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is.
 */
export const cloudAnalyseDrafts: FragmentDrafts<typeof cloudAnalyse> = {
  cy: {
    analysedCloud: "Dadansoddwyd yn y cwmwl", analysedDevice: "Dadansoddwyd ar y ddyfais hon",
    analysedBoth: "Dadansoddwyd yn rhannol yn y cwmwl, yn rhannol ar y ddyfais hon",
  },
  gd: {
    analysedCloud: "Air a sgrùdadh san neul", analysedDevice: "Air a sgrùdadh air an uidheam seo",
    analysedBoth: "Air a sgrùdadh pàirt san neul, pàirt air an uidheam seo",
  },
  ga: {
    analysedCloud: "Anailís déanta sa scamall", analysedDevice: "Anailís déanta ar an ngléas seo",
    analysedBoth: "Anailís déanta go páirteach sa scamall, go páirteach ar an ngléas seo",
  },
  fr: {
    analysedCloud: "Analysée dans le cloud", analysedDevice: "Analysée sur cet appareil",
    analysedBoth: "Analysée en partie dans le cloud, en partie sur cet appareil",
  },
  de: {
    analysedCloud: "In der Cloud analysiert", analysedDevice: "Auf diesem Gerät analysiert",
    analysedBoth: "Teils in der Cloud, teils auf diesem Gerät analysiert",
  },
  es: {
    analysedCloud: "Analizada en la nube", analysedDevice: "Analizada en este dispositivo",
    analysedBoth: "Analizada en parte en la nube y en parte en este dispositivo",
  },
  nl: {
    analysedCloud: "Geanalyseerd in de cloud", analysedDevice: "Geanalyseerd op dit apparaat",
    analysedBoth: "Deels in de cloud, deels op dit apparaat geanalyseerd",
  },
  it: {
    analysedCloud: "Analizzata nel cloud", analysedDevice: "Analizzata su questo dispositivo",
    analysedBoth: "Analizzata in parte nel cloud, in parte su questo dispositivo",
  },
  pt: {
    analysedCloud: "Analisada na nuvem", analysedDevice: "Analisada neste dispositivo",
    analysedBoth: "Analisada em parte na nuvem, em parte neste dispositivo",
  },
  da: {
    analysedCloud: "Analyseret i skyen", analysedDevice: "Analyseret på denne enhed",
    analysedBoth: "Analyseret delvis i skyen, delvis på denne enhed",
  },
  sv: {
    analysedCloud: "Analyserad i molnet", analysedDevice: "Analyserad på den här enheten",
    analysedBoth: "Analyserad delvis i molnet, delvis på den här enheten",
  },
  nb: {
    analysedCloud: "Analysert i skyen", analysedDevice: "Analysert på denne enheten",
    analysedBoth: "Analysert delvis i skyen, delvis på denne enheten",
  },
  fi: {
    analysedCloud: "Analysoitu pilvessä", analysedDevice: "Analysoitu tällä laitteella",
    analysedBoth: "Analysoitu osin pilvessä, osin tällä laitteella",
  },
  is: {
    analysedCloud: "Greint í skýinu", analysedDevice: "Greint í þessu tæki",
    analysedBoth: "Greint að hluta í skýinu, að hluta í þessu tæki",
  },
};
