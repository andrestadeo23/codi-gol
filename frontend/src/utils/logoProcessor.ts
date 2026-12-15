const MAX_LOGO_DIMENSION = 240;
const MAX_DATA_URL_LENGTH = 175_000;
const MAX_INPUT_FILE_BYTES = 30 * 1024 * 1024; // 30 MB (se reduce localmente a 240x240 px)
const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el contenido de la imagen.'));
      }
    };
    reader.onerror = () =>
      reject(new Error('Error al leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

async function drawImageSourceToCanvas(file: File): Promise<HTMLCanvasElement> {
  const isSvg =
    file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);

  // createImageBitmap decodifica PNG/JPG/WEBP grandes (10-30 MB) con mucho menor consumo de memoria
  if (!isSvg && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const scale = Math.min(
          1,
          MAX_LOGO_DIMENSION / Math.max(bitmap.width || 1, bitmap.height || 1)
        );
        const targetW = Math.max(1, Math.round(bitmap.width * scale));
        const targetH = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Tu navegador no permite procesar imágenes en canvas.');
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(bitmap, 0, 0, targetW, targetH);
        return canvas;
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback a FileReader + HTMLImageElement
    }
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () =>
      reject(
        new Error(
          'No se pudo decodificar la imagen seleccionada. Prueba con PNG, JPG o WEBP.'
        )
      );
    el.src = rawDataUrl;
  });

  const naturalW = img.naturalWidth || MAX_LOGO_DIMENSION;
  const naturalH = img.naturalHeight || MAX_LOGO_DIMENSION;
  const scale = Math.min(
    1,
    MAX_LOGO_DIMENSION / Math.max(naturalW, naturalH)
  );
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tu navegador no permite procesar imágenes en canvas.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);
  return canvas;
}

/**
 * Redimensiona y comprime localmente cualquier imagen (hasta 30 MB) a un WebP/PNG/JPEG
 * compacto de hasta 240x240 px para persistirlo en PostgreSQL y caché offline.
 */
export async function processClubLogoFile(file: File): Promise<string> {
  const isImage =
    file.type.startsWith('image/') || IMAGE_EXT_REGEX.test(file.name);
  if (!isImage) {
    throw new Error(
      'Selecciona un archivo de imagen válido (PNG, JPG, WEBP o SVG).'
    );
  }
  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error('La imagen supera el máximo de 30 MB.');
  }

  const canvas = await drawImageSourceToCanvas(file);

  let dataUrl = canvas.toDataURL('image/webp', 0.86);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/png');
  }
  if (dataUrl.length > MAX_DATA_URL_LENGTH) {
    dataUrl = canvas.toDataURL('image/webp', 0.72);
  }
  if (dataUrl.length > MAX_DATA_URL_LENGTH) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  }
  if (dataUrl.length > MAX_DATA_URL_LENGTH) {
    throw new Error(
      'La imagen procesada sigue siendo demasiado grande. Prueba con otro archivo.'
    );
  }

  return dataUrl;
}
