/**
 * X5 evidence badges: for each claim the photo panel makes, say how it is known. Pure: it reads only what the engine
 * already holds and never upgrades a claim. A model's answer is at most 'estimated'; only a direct measurement of the
 * pixels is 'measured', the person's own word is 'yours', and anything missing is 'unknown'.
 */
export type EvidenceLevel = 'measured' | 'estimated' | 'yours' | 'unknown';
export type PictureEvidence = 'raw-decoded' | 'embedded-preview' | 'picture-file' | 'unknown';

export interface EvidenceInput {
  kind: string;
  /** True only when the review pictures came from the RAW sensor data. */
  fromSensor?: boolean | null;
  /** The photo has been measured at all. */
  measured: boolean;
  /** Sharpness inside the camera's focus box; null when the file records no focus box. */
  focusSharpness?: number | null;
  subjectSource?: 'outline' | 'detector' | 'focus-point' | null;
  speciesSource?: 'model' | 'person' | null;
}

export interface Evidence {
  picture: PictureEvidence;
  subject: EvidenceLevel;
  species: EvidenceLevel;
  focus: EvidenceLevel;
}

export function evidenceFor(input: EvidenceInput): Evidence {
  const picture: PictureEvidence = input.kind === 'unsupported' ? 'unknown'
    : input.kind === 'raw' ? (input.fromSensor === true ? 'raw-decoded' : 'embedded-preview')
      : 'picture-file';
  // The outline is traced on the pixels; a detector box or the camera's AF point alone only estimates the subject.
  const subject: EvidenceLevel = input.subjectSource === 'outline' ? 'measured' : input.subjectSource ? 'estimated' : 'unknown';
  const species: EvidenceLevel = input.speciesSource === 'person' ? 'yours' : input.speciesSource === 'model' ? 'estimated' : 'unknown';
  // Focus is measured only where the camera recorded where it focused; otherwise the sharpest region is a guess at it.
  const focus: EvidenceLevel = !input.measured ? 'unknown'
    : typeof input.focusSharpness === 'number' && Number.isFinite(input.focusSharpness) ? 'measured' : 'estimated';
  return { picture, subject, species, focus };
}
