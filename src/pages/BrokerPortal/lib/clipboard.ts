import { makeT } from './i18n';
/** Re-encode any image blob as PNG — the only image type every browser's
 *  clipboard accepts. */
async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d unavailable');
  ctx.drawImage(bmp, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png encode failed'))), 'image/png'));
}

/** Copy an image to the clipboard so a broker can paste it straight into
 *  WhatsApp. Falls back to a download where the browser has no image clipboard. */
export async function copyImageToClipboard(url: string, download: string | null, isAr: boolean, current: () => boolean = () => true): Promise<void> {
  if (!current()) return;
  const t = makeT(isAr);
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    if (download) window.location.href = download;
    throw new Error(t('copyUnsupported'));
  }
  try {
    // The item is built synchronously with a PROMISE (Safari only allows a
    // clipboard write inside the click's own task).
    const png = fetch(url).then((r) => r.blob()).then(toPng);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return;
  } catch (e) {
    if (!current()) return;
    console.error('[broker-portal] image copy failed:', e);
    if (download) window.location.href = download;
    throw new Error(t('copyUnsupported'));
  }
}

export async function copyText(text: string, okMsg: string, failMsg: string, current: () => boolean = () => true): Promise<void> {
  if (!current()) return;
  try {
    await navigator.clipboard.writeText(text);
    void okMsg;
  } catch (e) {
    // Clipboard blocked (permissions / insecure context). The text is on
    // screen and selectable, so say so instead of opening a blocking prompt.
    if (!current()) return;
    console.error('[broker-portal] text copy failed:', e);
    throw new Error(failMsg);
  }
}

