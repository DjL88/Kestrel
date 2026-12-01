import type { FragmentDrafts } from './source';
import type { cameraDetails } from './cameraDetails';

/**
 * Drafts of the camera-details words (`cameraDetails.ts`) in every full language. DRAFT: written for meaning, without a
 * native speaker's check, like the rest of the V3 area.
 */
export const cameraDetailsDrafts: FragmentDrafts<typeof cameraDetails> = {
  cy: { shareCameraDetails: "Cynnwys manylion y camera", shareCameraDetailsNote: "Camera, lens, gosodiadau a phryd y'i tynnwyd, fel y dywed y gwreiddiol. Byth ble. JPEG yn unig." },
  gd: { shareCameraDetails: "Cuir a-steach mion-fhiosrachadh a' chamara", shareCameraDetailsNote: "Camara, lionsa, roghainnean agus cuin a chaidh a thogail, mar a chanas an tè thùsail. Chan ann càite idir. JPEG a-mhàin." },
  ga: { shareCameraDetails: "Cuir sonraí an cheamara san áireamh", shareCameraDetailsNote: "Ceamara, lionsa, socruithe agus cathain a tógadh é, mar a deir an bunleagan. Riamh cén áit. JPEG amháin." },
  fr: { shareCameraDetails: "Inclure les infos de l'appareil", shareCameraDetailsNote: "Appareil, objectif, réglages et date de prise de vue, tels que l'original les indique. Jamais le lieu. JPEG uniquement." },
  de: { shareCameraDetails: "Kameradaten einschließen", shareCameraDetailsNote: "Kamera, Objektiv, Einstellungen und Aufnahmezeit, wie das Original sie angibt. Nie der Ort. Nur JPEG." },
  es: { shareCameraDetails: "Incluir datos de la cámara", shareCameraDetailsNote: "Cámara, objetivo, ajustes y cuándo se hizo, tal como dice el original. Nunca dónde. Solo JPEG." },
  nl: { shareCameraDetails: "Cameragegevens toevoegen", shareCameraDetailsNote: "Camera, objectief, instellingen en wanneer de foto is gemaakt, zoals het origineel aangeeft. Nooit waar. Alleen JPEG." },
  it: { shareCameraDetails: "Includi i dati della fotocamera", shareCameraDetailsNote: "Fotocamera, obiettivo, impostazioni e quando è stata scattata, come indica l'originale. Mai il luogo. Solo JPEG." },
  pt: { shareCameraDetails: "Incluir dados da câmara", shareCameraDetailsNote: "Câmara, objetiva, definições e quando foi tirada, tal como diz o original. Nunca onde. Só JPEG." },
  da: { shareCameraDetails: "Medtag kameraoplysninger", shareCameraDetailsNote: "Kamera, objektiv, indstillinger og hvornår billedet blev taget, som originalen angiver. Aldrig hvor. Kun JPEG." },
  sv: { shareCameraDetails: "Ta med kamerauppgifter", shareCameraDetailsNote: "Kamera, objektiv, inställningar och när bilden togs, som originalet anger. Aldrig var. Endast JPEG." },
  nb: { shareCameraDetails: "Ta med kameraopplysninger", shareCameraDetailsNote: "Kamera, objektiv, innstillinger og når bildet ble tatt, slik originalen oppgir. Aldri hvor. Kun JPEG." },
  fi: { shareCameraDetails: "Sisällytä kameran tiedot", shareCameraDetailsNote: "Kamera, objektiivi, asetukset ja kuvausaika, kuten alkuperäinen kertoo. Ei koskaan paikkaa. Vain JPEG." },
  is: { shareCameraDetails: "Taka með upplýsingar um myndavél", shareCameraDetailsNote: "Myndavél, linsa, stillingar og hvenær myndin var tekin, eins og frumritið segir. Aldrei hvar. Aðeins JPEG." },
};
