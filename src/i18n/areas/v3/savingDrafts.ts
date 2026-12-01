import type { FragmentDrafts } from './source';
import type { saving } from './saving';

/**
 * Drafts of the saving words (`saving.ts`) in every full language. DRAFT: written for meaning, without a native
 * speaker's check, like the rest of the V3 area. Keep every {placeholder} as it is.
 */
export const savingDrafts: FragmentDrafts<typeof saving> = {
  cy: { savedIn: "Wedi'i gadw yn {place}", savedToDownloads: "Wedi'i roi i lawrlwythiadau eich porwr", savedNothing: "Ni chadwyd dim.", savedShowFolder: "Dangos yn y ffolder", savedTipShowFolder: "Dangos y ffeiliau a gadwyd yn Finder neu Explorer." },
  gd: { savedIn: "Air a shàbhaladh ann an {place}", savedToDownloads: "Air a thoirt do luchdaidhean a-nuas a' bhrabhsair agad", savedNothing: "Cha deach dad a shàbhaladh.", savedShowFolder: "Seall sa phasgan", savedTipShowFolder: "Seall na faidhlichean a chaidh a shàbhaladh ann am Finder no Explorer." },
  ga: { savedIn: "Sábháilte in {place}", savedToDownloads: "Tugtha d'íoslódálacha do bhrabhsálaí", savedNothing: "Níor sábháladh aon rud.", savedShowFolder: "Taispeáin san fhillteán", savedTipShowFolder: "Taispeáin na comhaid shábháilte in Finder nó Explorer." },
  fr: { savedIn: "Enregistré dans {place}", savedToDownloads: "Confié aux téléchargements de votre navigateur", savedNothing: "Rien n'a été enregistré.", savedShowFolder: "Afficher dans le dossier", savedTipShowFolder: "Afficher les fichiers enregistrés dans le Finder ou l'Explorateur." },
  de: { savedIn: "Gespeichert in {place}", savedToDownloads: "An die Downloads Ihres Browsers übergeben", savedNothing: "Es wurde nichts gespeichert.", savedShowFolder: "Im Ordner zeigen", savedTipShowFolder: "Die gespeicherten Dateien im Finder oder Explorer zeigen." },
  es: { savedIn: "Guardado en {place}", savedToDownloads: "Entregado a las descargas de tu navegador", savedNothing: "No se guardó nada.", savedShowFolder: "Mostrar en la carpeta", savedTipShowFolder: "Mostrar los archivos guardados en Finder o el Explorador." },
  nl: { savedIn: "Bewaard in {place}", savedToDownloads: "Overgedragen aan de downloads van je browser", savedNothing: "Er is niets bewaard.", savedShowFolder: "Toon in map", savedTipShowFolder: "Toon de bewaarde bestanden in Finder of Verkenner." },
  it: { savedIn: "Salvato in {place}", savedToDownloads: "Passato ai download del browser", savedNothing: "Non è stato salvato nulla.", savedShowFolder: "Mostra nella cartella", savedTipShowFolder: "Mostra i file salvati nel Finder o in Esplora file." },
  pt: { savedIn: "Guardado em {place}", savedToDownloads: "Entregue às transferências do seu navegador", savedNothing: "Nada foi guardado.", savedShowFolder: "Mostrar na pasta", savedTipShowFolder: "Mostrar os ficheiros guardados no Finder ou no Explorador." },
  da: { savedIn: "Gemt i {place}", savedToDownloads: "Givet til din browsers overførsler", savedNothing: "Intet blev gemt.", savedShowFolder: "Vis i mappe", savedTipShowFolder: "Vis de gemte filer i Finder eller Stifinder." },
  sv: { savedIn: "Sparad i {place}", savedToDownloads: "Lämnad till webbläsarens hämtningar", savedNothing: "Inget sparades.", savedShowFolder: "Visa i mapp", savedTipShowFolder: "Visa de sparade filerna i Finder eller Utforskaren." },
  nb: { savedIn: "Lagret i {place}", savedToDownloads: "Gitt til nettleserens nedlastinger", savedNothing: "Ingenting ble lagret.", savedShowFolder: "Vis i mappe", savedTipShowFolder: "Vis de lagrede filene i Finder eller Utforsker." },
  fi: { savedIn: "Tallennettu kohteeseen {place}", savedToDownloads: "Annettu selaimen latauksiin", savedNothing: "Mitään ei tallennettu.", savedShowFolder: "Näytä kansiossa", savedTipShowFolder: "Näytä tallennetut tiedostot Finderissa tai Resurssienhallinnassa." },
  is: { savedIn: "Vistað í {place}", savedToDownloads: "Afhent niðurhali vafrans", savedNothing: "Ekkert var vistað.", savedShowFolder: "Sýna í möppu", savedTipShowFolder: "Sýna vistaðar skrár í Finder eða Explorer." },
};
