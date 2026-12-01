/**
 * Edit › Adjust › Colour › White balance (V2's Kelvin and eyedropper in V3, 1 Dec 2026). British English; drafts for
 * every full language are in `whiteBalanceDrafts.ts`. Never overstate: a RAW's kelvin is an estimate read from the
 * file, and a JPEG has no recorded light to name.
 */

export const whiteBalance = {
  wbHeading: "White balance",
  wbTemperature: "Temperature",
  wbKelvin: "{k} K",
  wbAsShot: "As shot",
  wbAsShotTip: "The camera's own white balance: no temperature change, Warmth or Tint.",
  wbAsShotRaw: "As shot: about {k} K, estimated from the RAW file's own white balance.",
  wbReading: "Reading the camera's white balance from the RAW file…",
  wbRelativeRaw: "This RAW file gives no white balance InFlight can read, so Warmth and Tint move it from as shot.",
  wbRelativeJpeg: "A JPEG keeps no record of the light it was taken in, so Warmth and Tint move it from how it was saved.",
  wbRelativeOther: "This photo keeps no record of the light it was taken in, so Warmth and Tint move it from how it was saved.",
  tipKelvin: "The colour of the light the photo was taken in. A higher figure makes the photo warmer.",
  wbPick: "Pick a neutral spot",
  wbPickStop: "Stop picking",
  wbPickHow: "Click something in the photo that should be white or grey. Esc stops.",
  wbPicked: "White balance set from the spot you picked.",
  wbPickedLimited: "Set as far as the sliders go: the spot is still a little coloured.",
  wbPickUnreadable: "That spot is too bright, too dark or outside the photo to read. Try a light grey.",
  wbPickWaiting: "The picture is still being prepared. Try again in a moment.",
  histWbPicked: "White balance from a spot",
  histWbAsShot: "White balance as shot",
};
