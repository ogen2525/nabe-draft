// 写真を中央で正方形に切り抜き、小さな JPEG の data URL にする
export const PHOTO_PREFIX = 'data:image/jpeg;base64,';
export const PHOTO_MAX = 60000;

export async function resizeToDataUrl(file, size = 240, quality = 0.72) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    src = await new Promise((ok, ng) => {
      const img = new Image(); img.onload = () => ok(img); img.onerror = ng; img.src = URL.createObjectURL(file);
    });
  }
  const w = src.width, h = src.height, s = Math.min(w, h);
  const c = document.createElement('canvas'); c.width = c.height = size;
  c.getContext('2d').drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size);
  for (const q of [quality, 0.55, 0.4]) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length <= PHOTO_MAX) return url;
  }
  throw new Error('画像が大きすぎます');
}

export const isPhoto = (v) => typeof v === 'string' && v.startsWith(PHOTO_PREFIX) && v.length <= PHOTO_MAX;
