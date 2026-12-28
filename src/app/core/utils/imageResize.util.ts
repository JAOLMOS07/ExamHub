/** Ancho máximo guardado: ~200 ppp para un encabezado de hoja carta. */
export const MAX_IMAGE_WIDTH_PX = 1600;
/** Por debajo del límite de 1 MiB de un documento de Firestore. */
export const MAX_IMAGE_DATA_URL_CHARS = 900_000;
const JPEG_QUALITIES = [0.85, 0.7, 0.55];

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * Reduce una imagen para guardarla con una plantilla. Conserva PNG
 * (logos con fondo transparente) si cabe; si no, pasa a JPEG sobre
 * fondo blanco. Devuelve null si ni así cabe.
 */
export async function shrinkImageFile(file: File): Promise<string | null> {
  const img = await loadImage(await readAsDataUrl(file));
  const scale = Math.min(1, MAX_IMAGE_WIDTH_PX / img.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const png = canvas.toDataURL("image/png");
  if (png.length <= MAX_IMAGE_DATA_URL_CHARS) return png;

  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const quality of JPEG_QUALITIES) {
    const jpeg = canvas.toDataURL("image/jpeg", quality);
    if (jpeg.length <= MAX_IMAGE_DATA_URL_CHARS) return jpeg;
  }
  return null;
}
