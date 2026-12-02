import type { FragmentDrafts } from './source';

export const motionBlurWords = {
  maskMotionBlur: "Motion blur",
  maskMotionBlurHint: "Streaks pixels along an angle inside this area. 0 leaves the photo unchanged.",
  maskMotionAngle: "Blur angle",
};

export const motionBlurDrafts: FragmentDrafts<typeof motionBlurWords> = {
  cy: {
    maskMotionBlur: "Niwl mudiant",
    maskMotionBlurHint: "Ymestyn picseli ar hyd ongl yn yr ardal hon. Nid yw 0 yn newid y llun.",
    maskMotionAngle: "Ongl y niwl",
  },
  gd: {
    maskMotionBlur: "Doilleireachd gluasad",
    maskMotionBlurHint: "Sìnidh seo piogsalan ri taobh ceàirn san raon seo. Chan atharraich 0 an dealbh.",
    maskMotionAngle: "Ceàrn na doilleireachd",
  },
  ga: {
    maskMotionBlur: "Doiléiriú gluaisne",
    maskMotionBlurHint: "Síneann sé picteilíní feadh uillinne sa limistéar seo. Ní athraíonn 0 an grianghraf.",
    maskMotionAngle: "Uillinn an doiléirithe",
  },
  fr: {
    maskMotionBlur: "Flou de mouvement",
    maskMotionBlurHint: "Étire les pixels selon un angle dans cette zone. À 0, la photo ne change pas.",
    maskMotionAngle: "Angle du flou",
  },
  de: {
    maskMotionBlur: "Bewegungsunschärfe",
    maskMotionBlurHint: "Zieht die Pixel in diesem Bereich in eine Richtung. Bei 0 bleibt das Foto unverändert.",
    maskMotionAngle: "Winkel der Unschärfe",
  },
  es: {
    maskMotionBlur: "Desenfoque de movimiento",
    maskMotionBlurHint: "Estira los píxeles en una dirección dentro de esta zona. Con 0 no cambia la foto.",
    maskMotionAngle: "Ángulo del desenfoque",
  },
  nl: {
    maskMotionBlur: "Bewegingsonscherpte",
    maskMotionBlurHint: "Rekt pixels in deze zone in één richting uit. Bij 0 blijft de foto ongewijzigd.",
    maskMotionAngle: "Hoek van de onscherpte",
  },
  it: {
    maskMotionBlur: "Sfocatura di movimento",
    maskMotionBlurHint: "Allunga i pixel in una direzione in quest’area. A 0 la foto rimane invariata.",
    maskMotionAngle: "Angolo della sfocatura",
  },
  pt: {
    maskMotionBlur: "Desfoque de movimento",
    maskMotionBlurHint: "Alonga os píxeis numa direção nesta área. Com 0, a fotografia não muda.",
    maskMotionAngle: "Ângulo do desfoque",
  },
  da: {
    maskMotionBlur: "Bevægelsessløring",
    maskMotionBlurHint: "Trækker pixels i én retning i dette område. Ved 0 ændres fotoet ikke.",
    maskMotionAngle: "Sløringens vinkel",
  },
  sv: {
    maskMotionBlur: "Rörelseoskärpa",
    maskMotionBlurHint: "Drar ut pixlarna åt ett håll inom området. Vid 0 ändras inte fotot.",
    maskMotionAngle: "Oskärpans vinkel",
  },
  nb: {
    maskMotionBlur: "Bevegelsesuskarphet",
    maskMotionBlurHint: "Strekker pikslene i én retning i dette området. Ved 0 endres ikke bildet.",
    maskMotionAngle: "Uskarphetens vinkel",
  },
  fi: {
    maskMotionBlur: "Liike-epäterävyys",
    maskMotionBlurHint: "Venytä alueen pikseleitä yhteen suuntaan. Arvo 0 ei muuta kuvaa.",
    maskMotionAngle: "Sumennuksen kulma",
  },
  is: {
    maskMotionBlur: "Hreyfiþoka",
    maskMotionBlurHint: "Teygir pixla í eina átt á þessu svæði. Gildið 0 breytir ekki myndinni.",
    maskMotionAngle: "Horn hreyfiþoku",
  },
};
