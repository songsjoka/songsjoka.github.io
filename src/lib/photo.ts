import { Platform } from 'react-native';

const MAX_EDGE = 1600;
const QUALITY = 0.82;

/** Re-encode through a canvas: shrinks a phone photo and turns HEIC into JPEG. */
async function shrink(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  return blob ?? file;
}

/**
 * Open the phone's photo picker in a browser.
 * Resolves with a JPEG blob, or null when the user backs out.
 */
export function pickPhoto(): Promise<Blob | null> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return Promise.reject(new Error('اختيار الصور شغال من المتصفح.'));
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';

    let settled = false;
    const finish = (value: Blob | null) => {
      if (settled) return;
      settled = true;
      document.body.removeChild(input);
      resolve(value);
    };

    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return finish(null);
      try {
        finish(await shrink(file));
      } catch {
        finish(file);
      }
    };

    // iOS Safari never fires change when the sheet is dismissed: treat the
    // return to the page as a cancel so the button is not left hanging.
    const onFocus = () => setTimeout(() => finish(null), 2000);
    window.addEventListener('focus', onFocus, { once: true });

    document.body.appendChild(input);
    try {
      input.click();
    } catch (e) {
      window.removeEventListener('focus', onFocus);
      reject(e);
    }
  });
}
