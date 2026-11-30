import { assessAutoQuality, type AutoQualityAssessment } from './autoQualityGate';
import type { Pixels } from './colourCheck';
import { regionalDetailEvidence } from '../engine/regionalDetailGuard';

export interface AutoRenderReview { safe: boolean; reason: string }
const fail = (reason: string): AutoRenderReview => ({safe:false,reason});
const luma = (d: Uint8ClampedArray,p:number) => .2126*d[4*p]+.7152*d[4*p+1]+.0722*d[4*p+2];

/** Square dilation of a 0/1 mask by `r` pixels (separable running counts). */
function dilate(mask: Uint8Array, width: number, height: number, r: number): Uint8Array {
  const rows = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    let c = 0;
    for (let x = 0; x <= Math.min(width - 1, r); x++) c += mask[y * width + x];
    for (let x = 0; x < width; x++) {
      rows[y * width + x] = c > 0 ? 1 : 0;
      if (x + r + 1 < width) c += mask[y * width + x + r + 1];
      if (x - r >= 0) c -= mask[y * width + x - r];
    }
  }
  for (let x = 0; x < width; x++) {
    let c = 0;
    for (let y = 0; y <= Math.min(height - 1, r); y++) c += rows[y * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = c > 0 ? 1 : 0;
      if (y + r + 1 < height) c += rows[(y + r + 1) * width + x];
      if (y - r >= 0) c -= rows[(y - r) * width + x];
    }
  }
  return out;
}

/** A band brighter or darker than the rest of the picture's same tones by more than this (8-bit luma) is a halo. */
export const HALO_BAND_LEVELS = 4;

/**
 * Wide halo check: a subject edit with a feathered mask can light (or darken) a band tens of pixels wide just outside the
 * subject, which the one-pixel overshoot test cannot see. The band is 4 to 24 pixels outside the mask's edge at a
 * 2560-pixel long edge (scaled to this render). Its change is compared with what the same tones did in the far
 * background, so a global tone curve that treats dark and bright tones differently is not mistaken for a halo.
 * Returns the band's excess change in 8-bit luma levels, or null when there is too little band or background to judge.
 */
export function haloBandExcess(before: Pixels, after: Pixels, alpha: Float32Array): number | null {
  const { width, height } = before, count = width * height;
  const inside = new Uint8Array(count);
  for (let p = 0; p < count; p++) inside[p] = alpha[p] >= 0.5 ? 1 : 0;
  const scale = Math.max(width, height) / 2560;
  const inner = Math.max(1, Math.round(4 * scale)), outer = Math.max(inner + 2, Math.round(24 * scale));
  const near = dilate(inside, width, height, inner), band = dilate(inside, width, height, outer), reach = dilate(inside, width, height, 3 * outer);
  // What the edit did to each tone in the far background (16 bins of before-luma).
  const sum = new Float64Array(16), n = new Float64Array(16);
  for (let p = 0; p < count; p++) {
    if (reach[p]) continue;
    const b = luma(before.data, p), bin = Math.min(15, Math.floor(b / 16));
    sum[bin] += luma(after.data, p) - b; n[bin] += 1;
  }
  let excess = 0, judged = 0;
  for (let p = 0; p < count; p++) {
    if (!band[p] || near[p]) continue;
    const b = luma(before.data, p), bin = Math.min(15, Math.floor(b / 16));
    if (n[bin] < 20) continue;
    excess += luma(after.data, p) - b - sum[bin] / n[bin]; judged += 1;
  }
  return judged >= 32 ? excess / judged : null;
}

export interface SuperviseOptions {
  /** Also reject a wide halo band round each subject (haloBandExcess). V3 Auto asks for it; V2 callers keep the older checks. */
  haloBand?: boolean;
}

/** Compare actual rendered pixels, not proposed slider values. This is a
 * conservative unattended-edit gate, not an aesthetic score or neural model.
 * The caller supplies trusted subject masks at this exact render resolution.
 */
export function superviseAutoRender(before: Pixels, after: Pixels, subjects: readonly Float32Array[] = [], options: SuperviseOptions = {}): AutoRenderReview {
  const {width,height}=before, count=width*height;
  if (!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
      count>409600||after.width!==width||after.height!==height||before.data.length!==count*4||after.data.length!==count*4)
    return fail('The rendered comparison is incomplete');
  const global: AutoQualityAssessment=assessAutoQuality(before.data,after.data);
  if(!global.safe)return global;
  const structure=regionalDetailEvidence(before,after);
  if(structure.regions && (structure.ratio<.55 || structure.worstRegion<.4))
    return fail('The combined edit removed too much local detail');
  // Look for new overshoot beyond the original neighbourhood on both sides
  // of a strong edge. This is a halo indicator, not proof of every halo.
  let edgeCount=0, overshoot=0;
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const p=y*width+x;
    for(const step of [1,width]){
      const a=luma(before.data,p-step), b=luma(before.data,p), c=luma(before.data,p+step);
      if(Math.abs(a-c)<24||b<Math.min(a,c)-2||b>Math.max(a,c)+2)continue;
      edgeCount++;
      const na=luma(after.data,p-step),nb=luma(after.data,p),nc=luma(after.data,p+step);
      if(nb<Math.min(na,nc)-10||nb>Math.max(na,nc)+10)overshoot++;
    }
  }
  if(edgeCount>=32&&overshoot/edgeCount>.08)return fail('The combined edit introduced excessive edge overshoot');
  for(const alpha of subjects){
    if(alpha.length!==count||!alpha.every(a=>Number.isFinite(a)&&a>=0&&a<=1))return fail('Subject comparison is incomplete');
    let covered=0,newWhite=0,newBlack=0;
    for(let p=0;p<count;p++){
      if(alpha[p]<.8)continue;
      covered++;
      const i=p*4;
      if(Math.max(before.data[i],before.data[i+1],before.data[i+2])<254&&Math.max(after.data[i],after.data[i+1],after.data[i+2])>=254)newWhite++;
      if(luma(before.data,p)>5&&luma(after.data,p)<=5)newBlack++;
    }
    if(covered<16)return fail('A detected subject is too small to verify');
    if(newWhite/covered>.01||newBlack/covered>.01)return fail('A detected subject lost highlight or shadow detail');
    const evidence=regionalDetailEvidence(before,after,alpha);
    if(evidence.regions&&(evidence.ratio<.75||evidence.worstRegion<.6))return fail('A detected subject lost too much texture');
    if(options.haloBand){
      const band=haloBandExcess(before,after,alpha);
      if(band!==null&&Math.abs(band)>HALO_BAND_LEVELS)return fail('The edit made a halo round the subject');
    }
  }
  return {safe:true,reason:'Rendered clipping, colour and regional detail checks passed'};
}
