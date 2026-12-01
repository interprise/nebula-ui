/**
 * Le immagini dell'editor HTML (SXADV-6314): si scelgono dal PC, si riducono qui
 * nel browser e finiscono nel testo come `data:` URL. Cosi' si vedono subito nei
 * Banner in Home Page; in invio email il server le trasforma in parti incorporate
 * `cid:` (CORE, InlineImages), perche' Gmail e Outlook non mostrano un `data:`.
 *
 * I limiti vengono dal trasporto: il valore del campo viaggia nel post del form
 * (application/x-www-form-urlencoded) e Tomcat, di serie, rifiuta un post oltre
 * 2 MB (maxPostSize) con un HTTP 400.
 */

/** Il lato lungo dopo la riduzione: largo abbastanza per una mail o un banner. */
export const MAX_IMAGE_SIDE = 1200;
/** Il peso massimo di un'immagine dopo la riduzione (byte decodificati). */
export const MAX_IMAGE_BYTES = 300 * 1024;
/** La lunghezza massima del testo del campo con le immagini dentro: due o tre
 *  immagini. Non 2 MB meno qualcosa: lo stesso testo puo' viaggiare due volte
 *  nello stesso post. Nel dettaglio dei Banner il campo "SQL" (l'INSERT del
 *  banner, modificabile per il copia-incolla) lo ripete per intero, e l'URL-
 *  encoding del base64 (`+ / =`) aggiunge circa il 6%: 2 x 850 KB x 1,06 sta
 *  sotto i 2 MB, 2 x 1,5 MB no (HTTP 400 visto su ALFA il 01/12/2026). */
export const MAX_FIELD_BYTES = 850 * 1024;

const RASTER = /^image\/(png|jpe?g|gif|webp|bmp)$/i;
/** I tipi che restano come sono, e che il server sa incorporare in una mail
 *  (CORE InlineImages): un BMP si converte sempre. */
const KEPT_AS_IS = /^image\/(png|jpe?g|gif|webp)$/i;

const readAsDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Il file scelto non è leggibile.'));
    reader.readAsDataURL(file);
  });

/** Le misure entro `max` sul lato lungo, in proporzione; mai ingrandite. */
export function fitSize(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= max) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const k = max / long;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** I byte decodificati di un data URL base64; 0 se non lo e'. */
export function dataUrlBytes(src: string): number {
  const m = /^data:[^,;]*(?:;[^,;]*)*;base64,(.*)$/is.exec(src);
  if (!m) return 0;
  const b64 = m[1].replace(/\s/g, '');
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

const loadImage = (file: Blob) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Il file scelto non è un\'immagine leggibile.'));
    };
    img.src = url;
  });

/** Ha pixel trasparenti? Allora resta PNG: in JPEG lo sfondo diventerebbe nero. */
function hasAlpha(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

/**
 * Riduce l'immagine scelta: lato lungo entro MAX_IMAGE_SIDE, poi JPEG a qualita'
 * calante (o PNG, se ha trasparenze) finche' non sta in MAX_IMAGE_BYTES. Rifiuta
 * con un messaggio per l'utente un file che non e' un'immagine raster o che non
 * scende sotto il limite.
 */
export async function reduceImage(file: Blob): Promise<{ src: string; width: number; height: number }> {
  if (!RASTER.test(file.type)) {
    throw new Error('Si possono inserire solo immagini PNG, JPEG, GIF, WebP o BMP.');
  }
  const img = await loadImage(file);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  // Gia' nei limiti: resta il file com'e'. Un logo a tinte piatte non prende gli
  // artefatti del JPEG e una GIF animata resta animata.
  if (KEPT_AS_IS.test(file.type) && file.size <= MAX_IMAGE_BYTES
    && Math.max(naturalWidth, naturalHeight) <= MAX_IMAGE_SIDE) {
    const src = await readAsDataUrl(file);
    if (src.startsWith('data:image/')) return { src, width: naturalWidth, height: naturalHeight };
  }
  let { width, height } = fitSize(naturalWidth, naturalHeight);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Il browser non riesce a elaborare l\'immagine.');

  let alpha = false;
  const draw = () => {
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    // In JPEG un pixel trasparente diventerebbe nero: sotto ci va il bianco.
    if (!alpha) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
  };
  if (/png|gif|webp/i.test(file.type)) {
    alpha = true;
    draw();
    alpha = hasAlpha(ctx, width, height);
  }
  draw();

  for (let attempt = 0; attempt < 6; attempt++) {
    if (alpha) {
      const src = canvas.toDataURL('image/png');
      if (dataUrlBytes(src) <= MAX_IMAGE_BYTES) return { src, width, height };
    } else {
      for (const q of [0.85, 0.75, 0.65, 0.5]) {
        const src = canvas.toDataURL('image/jpeg', q);
        if (src.startsWith('data:image/jpeg') && dataUrlBytes(src) <= MAX_IMAGE_BYTES) {
          return { src, width, height };
        }
      }
    }
    // Ancora troppo pesante: si rimpicciolisce e si riprova.
    ({ width, height } = fitSize(width, height, Math.round(Math.max(width, height) * 0.75)));
    draw();
  }
  throw new Error('L\'immagine è troppo pesante anche dopo la riduzione: sceglierne una più piccola.');
}
