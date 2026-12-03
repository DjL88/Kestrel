import type { PrintLayout } from '../../../core/printLayout';

export interface PrintPhotoPage {
  width: number;
  height: number;
  print: (layout: PrintLayout) => void;
}

/** Keep the decoded JPEG ready for a synchronous Print click. Print the top-level document: the macOS Tauri
 * WebView handles window.print(), but not iframe.contentWindow.print() (tauri-apps/tauri#13451). The print stylesheet
 * excludes the whole editor and reveals only the physical page; it does not affect the screen. */
export async function preparePrintPage(blob: Blob, signal: AbortSignal): Promise<PrintPhotoPage> {
  signal.throwIfAborted();
  if (typeof window.print !== 'function') throw new Error('Print unavailable');
  const url = URL.createObjectURL(blob);
  const page = document.createElement('div');
  page.id = 'inflight-photo-print-page';
  page.style.display = 'none';
  page.setAttribute('aria-hidden', 'true');
  const style = document.createElement('style');
  style.media = 'print';
  const img = document.createElement('img');
  img.alt = '';
  img.src = url;
  page.appendChild(img);
  const finish = () => {
    page.style.display = 'none';
    style.remove();
    window.removeEventListener('afterprint', finish);
  };
  const dispose = () => {
    finish();
    signal.removeEventListener('abort', dispose);
    page.remove();
    URL.revokeObjectURL(url);
  };
  signal.addEventListener('abort', dispose, { once: true });
  try {
    await img.decode();
    signal.throwIfAborted();
    document.body.appendChild(page);
    return {
      width: img.naturalWidth, height: img.naturalHeight,
      print: ({ pageMm: p, imageMm: i }) => {
        signal.throwIfAborted();
        const id = '#inflight-photo-print-page';
        // Use millimetres, preserving the source pixel resolution. Leave 0.1 mm headroom for page rounding.
        style.textContent = `@page { size: ${p.width}mm ${p.height}mm; margin: 0; }
          html, body { margin: 0 !important; padding: 0 !important; min-width: 0 !important; min-height: 0 !important;
            width: auto !important; height: auto !important; overflow: visible !important; background: white !important; }
          body > :not(${id}), dialog::backdrop { display: none !important; }
          ${id} { display: flex !important; align-items: center; justify-content: center; box-sizing: border-box;
            width: ${p.width - 0.1}mm; height: ${p.height - 0.1}mm; }
          ${id} img { display: block; max-width: none; max-height: none; width: ${i.width}mm; height: ${i.height}mm; }`;
        window.addEventListener('afterprint', finish, { once: true });
        document.head.appendChild(style);
        try { window.print(); } catch (error) { finish(); throw error; }
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
