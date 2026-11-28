import { STRINGS } from '../strings';
import React from 'react';
import { COLLAGE_FORMATS, MAX_COLLAGE_EXPORT_PAGES, type CollageDocument } from '../../../core/collage';
import type { CollageExportRequest } from '../../engineClient/exportCollage';
import type { CollageOutput, CollageWindowCheck } from '../../../core/collageOutput';
import { collageOutputText } from '../../../i18n/areas/collageOutput';
import CollageOutputChoices from './CollageOutputChoices';
interface Props {
 document: CollageDocument; onClose:()=>void; onExport?: (request:CollageExportRequest)=>Promise<void>;
 /** Collage export choices (a preview): present only with it on. Checks every window at the chosen size before export. */
 onCheck?: (request:CollageExportRequest)=>CollageWindowCheck[];
}
export default function CollageExportDialog({document:doc,onClose,onExport,onCheck}:Props){
 const paper=COLLAGE_FORMATS[doc.format].unit==='mm';
 const [output,setOutput]=React.useState<CollageOutput>(paper?{kind:'print',dpi:300}:{kind:'social',scale:{kind:'x1'}});
 const [format,setFormat]=React.useState<CollageExportRequest['format']>(paper?'pdf':'jpeg');
 const [mode,setMode]=React.useState<'current'|'all'|'range'>(doc.pages.length>MAX_COLLAGE_EXPORT_PAGES?'range':doc.pages.length>1?'all':'current');
 const [first,setFirst]=React.useState(1);
 const [last,setLast]=React.useState(Math.min(doc.pages.length,MAX_COLLAGE_EXPORT_PAGES));
 const invalidRange=mode==='range' && (!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>doc.pages.length||last-first+1>MAX_COLLAGE_EXPORT_PAGES);
 const multiple=mode==='all'?doc.pages.length>1:mode==='range'&&last>first;
 const base={format,allPages:mode==='all',...(mode==='range'?{range:{first,last}}:{})} satisfies CollageExportRequest;
 const checks=React.useMemo(()=>onCheck&&!invalidRange?onCheck({...base,output}):[],
  [onCheck,invalidRange,format,mode,first,last,output,doc]);
 const soft=checks.filter(check=>check.low).length;
 const [busy,setBusy]=React.useState(false);
 const [error,setError]=React.useState('');
 const closeRef=React.useRef<HTMLButtonElement>(null);
 React.useEffect(()=>{closeRef.current?.focus();},[]);
 return <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4" onKeyDown={e=>{if(e.key==='Escape'&&!busy)onClose();}}>
  <section role="dialog" aria-modal="true" aria-labelledby="collage-export-title" className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl bg-[var(--bg-surface)] p-5 text-[var(--text-primary)] space-y-4">
   <div className="flex justify-between items-center"><h2 id="collage-export-title" className="text-lg font-semibold">{STRINGS.collageExport.title}</h2><button ref={closeRef} type="button" disabled={busy} onClick={onClose}>{STRINGS.collageExport.close}</button></div>
   <p className="text-sm">{COLLAGE_FORMATS[doc.format].label}</p>
   <fieldset className="space-y-2" disabled={busy}><legend className="font-medium">{STRINGS.collageExport.pages}</legend>
    <label className="flex items-center gap-2 min-h-10"><input type="radio" name="collage-pages" checked={mode==='current'} onChange={()=>setMode('current')}/>{STRINGS.collageExport.currentPage}</label>
    <label className="flex items-center gap-2 min-h-10"><input type="radio" name="collage-pages" disabled={doc.pages.length>MAX_COLLAGE_EXPORT_PAGES} checked={mode==='all'} onChange={()=>setMode('all')}/>{STRINGS.collageExport.allPages(doc.pages.length)}</label>
    {doc.pages.length>1 && <label className="flex items-center gap-2 min-h-10"><input type="radio" name="collage-pages" checked={mode==='range'} onChange={()=>setMode('range')}/>{STRINGS.collage.pageRange}</label>}
    {mode==='range' && <div className="flex gap-3">
      <label>{STRINGS.collage.firstPage}<input className="ml-2 w-16 rounded border p-1" type="number" min="1" max={doc.pages.length} value={first||''} onChange={e=>setFirst(Number(e.target.value))}/></label>
      <label>{STRINGS.collage.lastPage}<input className="ml-2 w-16 rounded border p-1" type="number" min={first||1} max={Math.min(doc.pages.length,first+MAX_COLLAGE_EXPORT_PAGES-1)} value={last||''} onChange={e=>setLast(Number(e.target.value))}/></label>
    </div>}
    {(invalidRange||doc.pages.length>MAX_COLLAGE_EXPORT_PAGES)&&<p role="status">{STRINGS.collage.rangeHelp(MAX_COLLAGE_EXPORT_PAGES)}</p>}
   </fieldset>
   <label className="block font-medium">{STRINGS.collageExport.fileFormat}<select disabled={busy} className="block mt-2 w-full rounded border bg-[var(--bg-surface)] p-2" value={format} onChange={e=>setFormat(e.target.value as CollageExportRequest['format'])}>{paper?<option value="pdf">{STRINGS.collageExport.albumPdf}</option>:<><option value="jpeg">JPEG</option><option value="png">PNG</option></>}</select></label>
   {onCheck&&<CollageOutputChoices format={doc.format} output={output} onChange={setOutput} checks={checks} disabled={busy}/>}
   <p className="text-sm text-[var(--text-secondary)]">{format==='pdf'?(onCheck&&output.kind==='print'?collageOutputText.pdfNote(output.dpi):STRINGS.collageExport.pdfNote):multiple?STRINGS.collageExport.zipNote:STRINGS.collageExport.singleNote}{onCheck?'':` ${STRINGS.collageExport.originalsNote}`}</p>
   {soft>0&&<p role="status" data-testid="collage-soft-summary" className="text-sm">{collageOutputText.lowSummary(soft)}</p>}
   {error&&<p role="alert" className="text-sm">{error}</p>}
   {!onExport&&<p role="status">{STRINGS.collageExport.unavailable}</p>}
   <button type="button" className="w-full min-h-11 rounded bg-[var(--brand-accent)] font-semibold text-[var(--text-on-accent)] disabled:opacity-50" disabled={busy||!onExport||invalidRange||(format==='pdf'&&!paper)} data-testid="collage-export-run" onClick={async()=>{if(!onExport)return;setBusy(true);setError('');try{await onExport(onCheck?{...base,output,...(soft?{acceptLowResolution:true,shownLowWindows:checks.filter(check=>check.low).map(check=>`${check.page}:${check.window}`)}:{})}:base);onClose();}catch(reason){setError(reason instanceof Error?reason.message:STRINGS.collageExport.failed);}finally{setBusy(false);}}}>{busy?STRINGS.collageExport.preparing:soft?collageOutputText.exportAnyway(soft):STRINGS.collageExport.export}</button>
  </section>
 </div>;
}
