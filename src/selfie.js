// Keep each photo well below the JSON upload limit, including base64 overhead.
export const MAX_SELFIE_DATA_LENGTH = 240000;

export function canvasSelfie(source, width = source.videoWidth || source.naturalWidth || source.width, height = source.videoHeight || source.naturalHeight || source.height) {
  if (!width || !height) throw new Error('The camera is not ready. Please take the photo again.');
  const scale = Math.min(1, 640 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  let size = {width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale))};
  for (;;) {
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not prepare the photo. Please try another browser.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    // JPEG encoding works on mobile browsers that fall back to a large PNG for WebP.
    let pngFallback = false;
    for (const quality of [.82, .68, .54, .4, .28]) {
      const data = canvas.toDataURL('image/jpeg', quality);
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(data)) throw new Error('The photo could not be prepared. Please take it again.');
      if (data.length <= MAX_SELFIE_DATA_LENGTH) return data;
      pngFallback = data.startsWith('data:image/png;');
      if (pngFallback) break; // PNG ignores quality; reduce its dimensions instead.
    }
    if (Math.max(size.width, size.height) <= 160) throw new Error('The photo is still too large. Please take it again.');
    size = {width: Math.max(1, Math.round(size.width * .75)), height: Math.max(1, Math.round(size.height * .75))};
  }
}

export async function smallSelfie(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.');
  let image;
  if (typeof globalThis.createImageBitmap === 'function') {
    try { image = await globalThis.createImageBitmap(file, {resizeWidth:640,resizeQuality:'high'}); } catch { /* Use the image decoder below on older phone browsers. */ }
  }
  let url;
  try {
    if (!image) {
      url = URL.createObjectURL(file);
      image = await new Promise((resolve, reject) => {
        const img = document.createElement('img');
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('That photo could not be read. Please take it again or choose a JPG.'));
        img.src = url;
      });
    }
    return canvasSelfie(image);
  } finally {
    image?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}


export async function prepareSelfieUpload(data) {
  if (typeof data !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) throw new Error('Please take or choose the visitor photo again.');
  if (data.length <= MAX_SELFIE_DATA_LENGTH) return data;
  const image = await new Promise((resolve, reject) => {
    const img = document.createElement('img');
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The photo could not be prepared. Please take it again.'));
    img.src = data;
  });
  return canvasSelfie(image);
}
