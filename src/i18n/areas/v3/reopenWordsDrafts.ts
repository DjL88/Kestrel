import type { FragmentDrafts } from './source';
import type { reopenWords } from './reopenWords';

/** Drafts of reopenWords.ts in every full language. DRAFT: written for meaning, without a native speaker's check. */
export const reopenWordsDrafts: FragmentDrafts<typeof reopenWords> = {
  cy: { msgReopenNotKept: "Doedd dim modd cofio {count} llun a ychwanegwyd o'r ddyfais hon yn y porwr hwn. Ychwanegwch nhw eto i'w gweld." },
  gd: { msgReopenNotKept: "Cha b' urrainn dhuinn {count} dealbhan a chaidh a chur ris on uidheam seo a chuimhneachadh sa bhrabhsair seo. Cuir ris a-rithist iad gus am faicinn." },
  ga: { msgReopenNotKept: "Níorbh fhéidir {count} grianghraf a cuireadh leis ón ngléas seo a mheabhrú sa bhrabhsálaí seo. Cuir leis arís iad chun iad a fheiceáil." },
  fr: { msgReopenNotKept: "{count} photos ajoutées depuis cet appareil n'ont pas pu être mémorisées dans ce navigateur. Ajoutez-les à nouveau pour les voir." },
  de: { msgReopenNotKept: "{count} Fotos, die von diesem Gerät hinzugefügt wurden, konnte dieser Browser sich nicht merken. Fügen Sie sie erneut hinzu, um sie zu sehen." },
  es: { msgReopenNotKept: "No se han podido recordar en este navegador {count} fotos añadidas desde este dispositivo. Añádelas de nuevo para verlas." },
  nl: { msgReopenNotKept: "{count} foto's die vanaf dit apparaat zijn toegevoegd, kon deze browser niet onthouden. Voeg ze opnieuw toe om ze te zien." },
  it: { msgReopenNotKept: "{count} foto aggiunte da questo dispositivo non sono state ricordate da questo browser. Aggiungile di nuovo per vederle." },
  pt: { msgReopenNotKept: "Não foi possível lembrar neste navegador {count} fotos adicionadas a partir deste dispositivo. Adicione-as de novo para as ver." },
  da: { msgReopenNotKept: "{count} fotos tilføjet fra denne enhed kunne ikke huskes i denne browser. Tilføj dem igen for at se dem." },
  sv: { msgReopenNotKept: "{count} foton som lades till från den här enheten kunde inte kommas ihåg i den här webbläsaren. Lägg till dem igen för att se dem." },
  nb: { msgReopenNotKept: "{count} bilder lagt til fra denne enheten kunne ikke huskes i denne nettleseren. Legg dem til igjen for å se dem." },
  fi: { msgReopenNotKept: "Tämä selain ei voinut muistaa {count} tältä laitteelta lisättyä kuvaa. Lisää ne uudelleen nähdäksesi ne." },
  is: { msgReopenNotKept: "Ekki var hægt að muna {count} myndir sem bætt var við úr þessu tæki í þessum vafra. Bættu þeim við aftur til að sjá þær." },
};
