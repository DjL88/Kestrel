import { useEffect, useId, useState } from 'react';
import { PRINT_PAPERS, printLayout, type PrintPaper } from '../../../core/printLayout';
import { language } from '../../../i18n/messages';
import { Sheet } from '../Sheet';
import { T, say } from '../text';
import { preparePrintPage, type PrintPhotoPage } from './printPhotoPage';

const centimetres = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });

export function PrintPhoto({ name, shape, make, onClose }: {
  name: string;
  shape: string;
  make: (signal: AbortSignal) => Promise<Blob>;
  onClose: () => void;
}) {
  const id = useId();
  const [paper, setPaper] = useState<PrintPaper>('A4');
  const [page, setPage] = useState<PrintPhotoPage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void make(abort.signal).then((blob) => preparePrintPage(blob, abort.signal)).then(
      (made) => { if (!abort.signal.aborted) setPage(made); },
      () => { if (!abort.signal.aborted) setFailed(true); },
    );
    return () => abort.abort();
  }, [make]);
  const layout = page ? printLayout(page.width, page.height, paper) : null;
  return (
    <Sheet open title={T.printPhoto} onClose={onClose} testId="v3-print-photo">
      <p>{name} · {shape}</p>
      <label htmlFor={id}>{T.printPhotoPaper}</label>
      <select id={id} className="v3-input" value={paper} onChange={(event) => setPaper(event.currentTarget.value as PrintPaper)}>
        {(Object.keys(PRINT_PAPERS) as PrintPaper[]).map((key) => <option key={key} value={key}>{PRINT_PAPERS[key].label}</option>)}
      </select>
      {failed ? <p role="alert">{T.printPhotoFailed}</p> : !layout ? <p role="status">{T.printPhotoWorking}</p> : (
        <>
          <p role="status">{say('printPhotoSize', {
            width: centimetres.format(layout.imageMm.width / 10), height: centimetres.format(layout.imageMm.height / 10), ppi: layout.ppi,
          })}</p>
          {layout.ppi < 200 && <p className="v3-muted">{T.printPhotoLowPpi}</p>}
        </>
      )}
      <button type="button" className="v3-primary" disabled={!page || !layout || failed}
        onClick={() => { if (page && layout) { try { page.print(layout); } catch { setFailed(true); } } }}>{T.printPhoto}</button>
    </Sheet>
  );
}
