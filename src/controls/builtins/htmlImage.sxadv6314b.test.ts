// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// SXADV-6314, contratto rivisto (01/12/2026):
//  1. MAX_FIELD_BYTES = 850 KiB (due copie url-encoded del valore nel post).
//  6. reduceImage: png/jpeg/gif/webp gia' entro MAX_IMAGE_SIDE e MAX_IMAGE_BYTES
//     restano il file originale (data URL dei suoi stessi byte, stesso tipo: una
//     GIF animata resta GIF). Un BMP si converte sempre. Oltre il lato massimo si
//     riduce con fitSize.
//
// jsdom non decodifica immagini e non ha canvas: l'ambiente del browser e'
// sostituito con finti che dichiarano le dimensioni (createImageBitmap, Image,
// URL.createObjectURL) e un canvas che rende un JPEG/PNG piccolo noto. Le prove
// guardano solo cio' che reduceImage restituisce.

const { MAX_FIELD_BYTES, MAX_IMAGE_BYTES, reduceImage } = await import('./htmlImage');

const CANVAS_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==';
const CANVAS_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** Dimensioni che i finti dichiarano per la prossima immagine decodificata. */
const dim = { w: 10, h: 10 };
const drawn: Array<{ w: number; h: number }> = [];

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

const saved: Record<string, unknown> = {};

beforeEach(() => {
  dim.w = 10;
  dim.h = 10;
  drawn.length = 0;
  saved.createImageBitmap = (globalThis as Record<string, unknown>).createImageBitmap;
  saved.Image = (globalThis as Record<string, unknown>).Image;
  saved.createObjectURL = URL.createObjectURL;
  saved.revokeObjectURL = URL.revokeObjectURL;
  (globalThis as Record<string, unknown>).createImageBitmap = async () => ({
    width: dim.w, height: dim.h, close() {},
  });
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    naturalWidth = 0; naturalHeight = 0; width = 0; height = 0;
    private l: Array<() => void> = [];
    addEventListener(t: string, f: () => void) { if (t === 'load') this.l.push(f); }
    removeEventListener() {}
    decode() { this.fill(); return Promise.resolve(); }
    private fill() { this.naturalWidth = this.width = dim.w; this.naturalHeight = this.height = dim.h; }
    set src(_v: string) {
      this.fill();
      setTimeout(() => { this.onload?.(); for (const f of this.l) f(); }, 0);
    }
    get src() { return ''; }
  }
  (globalThis as Record<string, unknown>).Image = FakeImage;
  (window as unknown as Record<string, unknown>).Image = FakeImage;
  URL.createObjectURL = () => 'blob:finto';
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const size = () => ({ w: this.width, h: this.height });
    return {
      drawImage: () => { drawn.push(size()); },
      fillRect() {}, clearRect() {}, fillStyle: '#fff', imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h }),
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((type?: string) =>
    type === 'image/png' ? CANVAS_PNG : CANVAS_JPEG);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback, type?: string) {
    const src = type === 'image/png' ? CANVAS_PNG : CANVAS_JPEG;
    const bin = atob(src.split(',')[1]);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    setTimeout(() => cb(new Blob([u], { type: type ?? 'image/png' })), 0);
  });
});

afterEach(() => {
  (globalThis as Record<string, unknown>).createImageBitmap = saved.createImageBitmap;
  (globalThis as Record<string, unknown>).Image = saved.Image;
  (window as unknown as Record<string, unknown>).Image = saved.Image;
  URL.createObjectURL = saved.createObjectURL as typeof URL.createObjectURL;
  URL.revokeObjectURL = saved.revokeObjectURL as typeof URL.revokeObjectURL;
  vi.restoreAllMocks();
});

describe('MAX_FIELD_BYTES rivisto (SXADV-6314)', () => {
  it('vale 850 KiB', () => expect(MAX_FIELD_BYTES).toBe(850 * 1024));
});

describe('reduceImage: un file gia\' entro i limiti resta l\'originale (SXADV-6314)', () => {
  // GIF animata vera, due fotogrammi (GIF89a + NETSCAPE2.0): i suoi byte devono restare tali.
  const GIF_ANIM = Uint8Array.from(atob(
    'R0lGODlhAQABAIABAP8AAP///yH/C05FVFNDQVBFMi4wAwEAAAAh+QQAMgAAACwAAAAAAQABAAACAkQBACH5BAAyAAAALAAAAAABAAEAAAICTAEAOw=='),
  (c) => c.charCodeAt(0));
  const PNG = Uint8Array.from(atob(CANVAS_PNG.split(',')[1]), (c) => c.charCodeAt(0));
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
  const WEBP = new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([26, 0, 0, 0], [...'WEBPVP8L'].map((c) => c.charCodeAt(0)), [13, 0, 0, 0, 47, 0, 0, 0, 16, 7, 16, 17, 17, 136, 136, 254, 7, 0]));

  const CASI: Array<[string, Uint8Array, string]> = [
    ['GIF animata', GIF_ANIM, 'image/gif'],
    ['PNG', PNG, 'image/png'],
    ['JPEG', JPEG, 'image/jpeg'],
    ['WebP', WEBP, 'image/webp'],
  ];
  for (const [nome, bytes, type] of CASI) {
    it(`${nome} 300x200: data URL dei suoi stessi byte, stesso tipo`, async () => {
      dim.w = 300; dim.h = 200;
      const r = await reduceImage(new File([bytes as Uint8Array<ArrayBuffer>], `x.${type.split('/')[1]}`, { type }));
      expect(r.src).toBe(`data:${type};base64,${toB64(bytes)}`);
      expect(r.width).toBe(300);
      expect(r.height).toBe(200);
    });
  }

  it('GIF animata: niente canvas (ridisegnarla la renderebbe statica)', async () => {
    dim.w = 50; dim.h = 50;
    const r = await reduceImage(new File([GIF_ANIM], 'anim.gif', { type: 'image/gif' }));
    expect(r.src.startsWith('data:image/gif;base64,')).toBe(true);
    expect(drawn).toEqual([]);
  });

  it('PNG piccolo di lato ma oltre MAX_IMAGE_BYTES: non resta l\'originale', async () => {
    dim.w = 800; dim.h = 600;
    const big = new Uint8Array(MAX_IMAGE_BYTES + 10);
    big.set(PNG.subarray(0, 8));
    const r = await reduceImage(new File([big], 'grande.png', { type: 'image/png' }));
    expect(r.src).not.toBe(`data:image/png;base64,${toB64(big)}`);
    // ritorno entro il limite
    const bin = atob(r.src.split(',')[1] ?? '');
    expect(bin.length).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
  });

  it('PNG oltre il lato massimo: ridotto a 1200 sul lato lungo', async () => {
    dim.w = 2400; dim.h = 1200;
    const r = await reduceImage(new File([PNG], 'largo.png', { type: 'image/png' }));
    expect({ w: r.width, h: r.height }).toEqual({ w: 1200, h: 600 });
    expect(r.src).not.toBe(`data:image/png;base64,${toB64(PNG)}`);
  });
});

describe('reduceImage: BMP si converte sempre (SXADV-6314)', () => {
  // BMP 1x1 24 bit
  const BMP = new Uint8Array([
    0x42, 0x4d, 0x3a, 0, 0, 0, 0, 0, 0, 0, 0x36, 0, 0, 0, 0x28, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0x18, 0,
    0, 0, 0, 0, 4, 0, 0, 0, 0x13, 0x0b, 0, 0, 0x13, 0x0b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0]);

  it('un BMP piccolo non resta BMP: diventa PNG o JPEG', async () => {
    dim.w = 1; dim.h = 1;
    const r = await reduceImage(new File([BMP], 'scansione.bmp', { type: 'image/bmp' }));
    expect(r.src).not.toMatch(/^data:image\/(x-ms-)?bmp/i);
    expect(r.src).toMatch(/^data:image\/(png|jpeg);base64,/);
  });
});
