import type { FragmentDrafts } from './source';
import type { accountMenu } from './accountMenu';

/**
 * Drafts of the account menu words (`accountMenu.ts`) in every full language. DRAFT: written for meaning, without a
 * native speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is.
 */
export const accountMenuDrafts: FragmentDrafts<typeof accountMenu> = {
  cy: { accountMenuName: "Cyfrif a gosodiadau", accountMenuNamed: "{name}: cyfrif a gosodiadau", menuShortcuts: "Llwybrau byr bysellfwrdd" },
  gd: { accountMenuName: "Cunntas is roghainnean", accountMenuNamed: "{name}: cunntas is roghainnean", menuShortcuts: "Ath-ghoiridean a' mheur-chlàir" },
  ga: { accountMenuName: "Cuntas agus socruithe", accountMenuNamed: "{name}: cuntas agus socruithe", menuShortcuts: "Aicearraí méarchláir" },
  fr: { accountMenuName: "Compte et réglages", accountMenuNamed: "{name} : compte et réglages", menuShortcuts: "Raccourcis clavier" },
  de: { accountMenuName: "Konto und Einstellungen", accountMenuNamed: "{name}: Konto und Einstellungen", menuShortcuts: "Tastenkürzel" },
  es: { accountMenuName: "Cuenta y ajustes", accountMenuNamed: "{name}: cuenta y ajustes", menuShortcuts: "Atajos de teclado" },
  nl: { accountMenuName: "Account en instellingen", accountMenuNamed: "{name}: account en instellingen", menuShortcuts: "Sneltoetsen" },
  it: { accountMenuName: "Account e impostazioni", accountMenuNamed: "{name}: account e impostazioni", menuShortcuts: "Scorciatoie da tastiera" },
  pt: { accountMenuName: "Conta e definições", accountMenuNamed: "{name}: conta e definições", menuShortcuts: "Atalhos de teclado" },
  da: { accountMenuName: "Konto og indstillinger", accountMenuNamed: "{name}: konto og indstillinger", menuShortcuts: "Tastaturgenveje" },
  sv: { accountMenuName: "Konto och inställningar", accountMenuNamed: "{name}: konto och inställningar", menuShortcuts: "Kortkommandon" },
  nb: { accountMenuName: "Konto og innstillinger", accountMenuNamed: "{name}: konto og innstillinger", menuShortcuts: "Hurtigtaster" },
  fi: { accountMenuName: "Tili ja asetukset", accountMenuNamed: "{name}: tili ja asetukset", menuShortcuts: "Pikanäppäimet" },
  is: { accountMenuName: "Aðgangur og stillingar", accountMenuNamed: "{name}: aðgangur og stillingar", menuShortcuts: "Flýtilyklar" },
};
