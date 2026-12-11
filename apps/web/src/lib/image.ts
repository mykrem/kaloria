/**
 * Kliensoldali kicsinyítés: max. 1600 px hosszabb oldal, JPEG 0,8.
 * A canvasra rajzolás egyben eltávolítja az EXIF/GPS metaadatokat; a tájolást a böngésző alkalmazza.
 */
export const MAX_SIDE = 1600;
export const JPEG_QUALITY = 0.8;

export async function resizeImage(file: Blob, maxSide = MAX_SIDE, quality = JPEG_QUALITY): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Ez nem képfájl.');
  if (file.size > 40 * 1024 * 1024) throw new Error('A kép túl nagy (max. 40 MB).');
  let bmp: ImageBitmap | HTMLImageElement;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // régebbi Safari / HEIC: <img> dekódolás
    bmp = await new Promise<HTMLImageElement>((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        res(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        rej(new Error('A kép nem olvasható (próbálj JPEG vagy PNG formátumot).'));
      };
      img.src = url;
    });
  }
  const w = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width;
  const h = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A böngésző nem tudja feldolgozni a képet.');
  ctx.fillStyle = '#fff'; // átlátszó PNG → fehér háttér JPEG-ben
  ctx.fillRect(0, 0, cw, ch);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, cw, ch);
  if ('close' in bmp) bmp.close();
  return canvas.toDataURL('image/jpeg', quality);
}
