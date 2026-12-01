// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';

// SXADV-6314 — immagini nell'editor HTML (TipTap). Funzioni pure di
// htmlImage.ts, provate sul contratto (chi prova non e' chi implementa):
//  - MAX_IMAGE_SIDE = 1200, MAX_IMAGE_BYTES = 300 KiB, MAX_FIELD_BYTES con due copie url-encoded sotto i 2 MB;
//  - fitSize: proporzioni mantenute, lato lungo <= max, mai ingrandire, interi,
//    mai 0 per input positivi;
//  - dataUrlBytes: byte decodificati di un data URL base64 (padding contato),
//    0 per tutto il resto;
//  - reduceImage: rifiuta con un messaggio italiano per l'utente un file che
//    non e' un'immagine raster (png/jpeg/gif/webp/bmp). Il canvas in jsdom non
//    c'e': la riduzione vera non e' provata qui.

const mod = await import('./htmlImage');
const { MAX_IMAGE_SIDE, MAX_IMAGE_BYTES, MAX_FIELD_BYTES, fitSize, dataUrlBytes, reduceImage } = mod;

describe('htmlImage: costanti (SXADV-6314)', () => {
  it('MAX_IMAGE_SIDE e\' 1200 px', () => expect(MAX_IMAGE_SIDE).toBe(1200));
  it('MAX_IMAGE_BYTES e\' 300 KiB', () => expect(MAX_IMAGE_BYTES).toBe(300 * 1024));
  // Contratto cambiato durante il lavoro (01/12/2026): il dettaglio dei Banner
  // rimanda lo stesso testo due volte nel post (campo SQL), url-encoded (+6%).
  it('MAX_FIELD_BYTES: due copie url-encoded stanno sotto i 2 MB del maxPostSize di Tomcat', () => {
    expect(2 * MAX_FIELD_BYTES * 1.06).toBeLessThan(2 * 1024 * 1024);
  });
  it('un\'immagine al limite sta piu\' volte nel limite del campo (base64 = 4/3)', () => {
    expect(Math.ceil(MAX_IMAGE_BYTES * 4 / 3)).toBeLessThan(MAX_FIELD_BYTES);
  });
});

describe('fitSize: riduzione proporzionale (SXADV-6314)', () => {
  it('un\'immagine gia\' piccola non cambia (mai ingrandire)', () => {
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitSize(1, 1)).toEqual({ width: 1, height: 1 });
  });

  it('esattamente al limite non cambia', () => {
    expect(fitSize(1200, 1200)).toEqual({ width: 1200, height: 1200 });
    expect(fitSize(1200, 300)).toEqual({ width: 1200, height: 300 });
  });

  it('orizzontale grande: larghezza al limite, altezza in proporzione', () => {
    expect(fitSize(2400, 1200)).toEqual({ width: 1200, height: 600 });
    expect(fitSize(4000, 3000)).toEqual({ width: 1200, height: 900 });
  });

  it('verticale grande: altezza al limite, larghezza in proporzione', () => {
    expect(fitSize(3000, 4000)).toEqual({ width: 900, height: 1200 });
  });

  it('quadrata grande', () => {
    expect(fitSize(5000, 5000)).toEqual({ width: 1200, height: 1200 });
  });

  it('il max esplicito vale al posto del predefinito', () => {
    expect(fitSize(1000, 500, 100)).toEqual({ width: 100, height: 50 });
    expect(fitSize(50, 20, 100)).toEqual({ width: 50, height: 20 });
  });

  it('risultati interi arrotondati', () => {
    // 1201x1000 -> 1200 x 999.167 -> 999
    expect(fitSize(1201, 1000)).toEqual({ width: 1200, height: 999 });
    // 3000x1001 -> 1200 x 400.4 -> 400
    expect(fitSize(3000, 1001)).toEqual({ width: 1200, height: 400 });
    // 3000x1002 -> 1200 x 400.8 -> 401
    expect(fitSize(3000, 1002)).toEqual({ width: 1200, height: 401 });
  });

  it('una striscia sottilissima non va a 0', () => {
    const r = fitSize(100000, 1);
    expect(r.width).toBe(1200);
    expect(r.height).toBeGreaterThanOrEqual(1);
    const v = fitSize(1, 100000);
    expect(v.height).toBe(1200);
    expect(v.width).toBeGreaterThanOrEqual(1);
  });

  it('proprieta\': su molte misure il lato lungo <= max, interi, >= 1, mai ingrandite, proporzione mantenuta', () => {
    // generatore deterministico (LCG), niente dipendenze
    let seed = 12345;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return 1 + (seed % n); };
    for (let k = 0; k < 5000; k++) {
      const w = rnd(k % 2 ? 20000 : 3000);
      const h = rnd(k % 3 ? 20000 : 3000);
      const max = k % 5 === 0 ? rnd(2000) : MAX_IMAGE_SIDE;
      const r = k % 5 === 0 ? fitSize(w, h, max) : fitSize(w, h);
      const ctx = `${w}x${h} max ${max} -> ${r.width}x${r.height}`;
      expect(Number.isInteger(r.width) && Number.isInteger(r.height), ctx).toBe(true);
      expect(r.width, ctx).toBeGreaterThanOrEqual(1);
      expect(r.height, ctx).toBeGreaterThanOrEqual(1);
      expect(Math.max(r.width, r.height), ctx).toBeLessThanOrEqual(Math.max(max, 1));
      expect(r.width, ctx).toBeLessThanOrEqual(w);
      expect(r.height, ctx).toBeLessThanOrEqual(h);
      if (Math.max(w, h) <= max) expect(r, ctx).toEqual({ width: w, height: h });
      else {
        // il lato lungo e' esattamente il max
        expect(Math.max(r.width, r.height), ctx).toBe(max);
        // il lato corto e' quello proporzionale arrotondato (o 1 se sarebbe 0)
        const short = Math.min(w, h) * max / Math.max(w, h);
        expect(Math.abs(Math.min(r.width, r.height) - Math.max(1, short)), ctx).toBeLessThanOrEqual(0.5 + 1e-9);
      }
    }
  });
});

function b64(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes));
}

describe('dataUrlBytes: byte decodificati (SXADV-6314)', () => {
  it('nessun padding: 3 byte = 4 caratteri', () => {
    expect(dataUrlBytes(`data:image/png;base64,${b64([1, 2, 3])}`)).toBe(3);
  });

  it('un "=" di padding', () => {
    const s = b64([1, 2]);
    expect(s.endsWith('=') && !s.endsWith('==')).toBe(true);
    expect(dataUrlBytes(`data:image/png;base64,${s}`)).toBe(2);
  });

  it('due "=" di padding', () => {
    const s = b64([1]);
    expect(s.endsWith('==')).toBe(true);
    expect(dataUrlBytes(`data:image/jpeg;base64,${s}`)).toBe(1);
  });

  it('per ogni lunghezza da 0 a 64 byte e\' la lunghezza vera', () => {
    for (let n = 1; n <= 64; n++) {
      const bytes = Array.from({ length: n }, (_, i) => (i * 37) & 255);
      expect(dataUrlBytes(`data:image/gif;base64,${b64(bytes)}`), `n=${n}`).toBe(n);
    }
  });

  it('immagine grande: 300 KiB esatti', () => {
    const n = 300 * 1024;
    const chars = Math.ceil(n / 3) * 4;
    const pad = (3 - (n % 3)) % 3;
    const body = 'A'.repeat(chars - pad) + '='.repeat(pad);
    expect(dataUrlBytes(`data:image/webp;base64,${body}`)).toBe(n);
  });

  it('0 per cio\' che non e\' un data URL base64', () => {
    expect(dataUrlBytes('')).toBe(0);
    expect(dataUrlBytes('https://example.invalid/a.png')).toBe(0);
    expect(dataUrlBytes('images/logo.png')).toBe(0);
    expect(dataUrlBytes('data:image/svg+xml,%3Csvg%3E%3C/svg%3E')).toBe(0);
    expect(dataUrlBytes('data:text/plain,ciao')).toBe(0);
    expect(dataUrlBytes('AAAA')).toBe(0);
  });
});

describe('reduceImage: rifiuto dei file non raster (SXADV-6314)', () => {
  const ITALIANO = /immagin|file|formato|supportat|non /i;

  async function rifiuto(blob: Blob): Promise<Error> {
    let err: unknown = null;
    try {
      await reduceImage(blob);
    } catch (e) {
      err = e;
    }
    expect(err, `reduceImage ha accettato ${blob.type || '(senza tipo)'}`).toBeInstanceOf(Error);
    return err as Error;
  }

  it('un file di testo e\' rifiutato con un messaggio italiano', async () => {
    const e = await rifiuto(new Blob(['ciao'], { type: 'text/plain' }));
    expect(e.message.trim().length).toBeGreaterThan(0);
    expect(e.message).toMatch(ITALIANO);
  });

  it('un SVG e\' rifiutato (non e\' raster) con un messaggio italiano', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>';
    const e = await rifiuto(new Blob([svg], { type: 'image/svg+xml' }));
    expect(e.message).toMatch(ITALIANO);
  });

  it('un PDF e\' rifiutato', async () => {
    const e = await rifiuto(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
    expect(e.message).toMatch(ITALIANO);
  });

  it('il messaggio non e\' un errore tecnico inglese del browser', async () => {
    const e = await rifiuto(new Blob(['x'], { type: 'text/html' }));
    expect(e.message).not.toMatch(/^(TypeError|Error:|undefined|null|Failed|Cannot|The source)/);
  });
});
