import assert from 'node:assert/strict';
import test from 'node:test';
import { superviseAutoRender } from './autoRenderSupervisor';
const width=128,height=128;
function image(value:(x:number,y:number)=>number){
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;data.fill(value(x,y),i,i+3);data[i+3]=255;}
  return {width,height,data};
}
test('preserved structure and gentle brightness pass',()=>{
  assert.equal(superviseAutoRender(image(x=>x%8<4?90:150),image(x=>x%8<4?100:160)).safe,true);
});
test('a small protected subject cannot lose structure or clipping unnoticed',()=>{
  const before=image(x=>x%8<4?90:150);
  const after=image((x,y)=>x<16&&y<16?120:x%8<4?90:150);
  const mask=Float32Array.from({length:width*height},(_,i)=>i%width<16&&Math.floor(i/width)<16?1:0);
  assert.equal(superviseAutoRender(before,after,[mask]).safe,false);
  const clipped=image((x,y)=>x<16&&y<16?255:x%8<4?90:150);
  assert.equal(superviseAutoRender(before,clipped,[mask]).safe,false);
});
test('new edge overshoot is rejected',()=>{
  const before=image(x=>x%8<4?80:170);
  const after=image(x=>x%8===3?40:x%8===4?210:x%8<4?80:170);
  assert.match(superviseAutoRender(before,after).reason,/overshoot/);
});
test('invalid comparison geometry or mask is rejected',()=>{
  const before=image(()=>120);
  assert.equal(superviseAutoRender(before,{...before,width:64}).safe,false);
  assert.equal(superviseAutoRender(before,before,[new Float32Array(1)]).safe,false);
});

test('a wide halo band from a feathered subject lift is rejected when the halo check is asked for', async () => {
  const { haloBandExcess } = await import('./autoRenderSupervisor');
  // A dark disc (the subject) on a mid-grey sky with gentle texture, 128 px: the band check scales to this size.
  const inDisc = (x: number, y: number) => (x - 64) ** 2 + (y - 64) ** 2 < 20 ** 2;
  const before = image((x, y) => inDisc(x, y) ? 60 : 150 + ((x * 7 + y * 3) % 5));
  const mask = Float32Array.from({ length: width * height }, (_, i) => inDisc(i % width, Math.floor(i / width)) ? 1 : 0);
  // The subject lifted through a mask whose feather spills about 8 px into the sky: a bright band round the subject.
  const spill = (x: number, y: number) => { const d = Math.hypot(x - 64, y - 64) - 20; return d <= 0 ? 1 : Math.max(0, 1 - d / 8); };
  const haloed = image((x, y) => inDisc(x, y) ? 90 : Math.min(255, 150 + ((x * 7 + y * 3) % 5) + 18 * spill(x, y)));
  assert.ok((haloBandExcess(before, haloed, mask) ?? 0) > 4);
  assert.match(superviseAutoRender(before, haloed, [mask], { haloBand: true }).reason, /halo/);
  // The same subject lift with a clean edge, plus a global lift of the sky, is not a halo.
  const clean = image((x, y) => inDisc(x, y) ? 90 : 160 + ((x * 7 + y * 3) % 5));
  assert.ok(Math.abs(haloBandExcess(before, clean, mask) ?? 0) <= 4);
  assert.equal(superviseAutoRender(before, clean, [mask], { haloBand: true }).reason.includes('halo'), false);
  // Without the option the older checks alone decide (V2 callers are unchanged).
  assert.equal(superviseAutoRender(before, haloed, [mask]).reason.includes('halo'), false);
});
