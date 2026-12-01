// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { serverHtml, HTML_POLICY } from './serverHtml';

// SXADV-6314 — «il banner mostra le immagini in Home Page». Il banner e' scritto
// con l'editor HTML (TipTap) che inserisce le immagini come data URL; la Home
// Page lo passa da serverHtml(html, HTML_POLICY.content). Contratto:
//  - <img src="data:image/(jpeg|png|gif|webp);base64,..."> resta con lo stesso src,
//    e con width / height / alt;
//  - src data:image/svg+xml, javascript:, data:text/html non sopravvivono;
//  - onerror (e ogni on*) non sopravvive.

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKAA/9k=';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const WEBP = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';

function parse(html: string): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d;
}

const content = (html: string) => parse(serverHtml(html, HTML_POLICY.content));

describe('Home Page: le immagini del banner si vedono (SXADV-6314)', () => {
  for (const [tipo, src] of [['jpeg', JPEG], ['png', PNG], ['gif', GIF], ['webp', WEBP]] as const) {
    it(`data:image/${tipo};base64 resta con lo stesso src`, () => {
      const out = content(`<p>Avviso <img src="${src}" alt="logo"> fine</p>`);
      const img = out.querySelector('img');
      expect(img, `immagine ${tipo} tolta: ${out.innerHTML.slice(0, 200)}`).not.toBeNull();
      expect(img!.getAttribute('src')).toBe(src);
      expect(out.textContent).toBe('Avviso  fine');
    });
  }

  it('width, height e alt restano', () => {
    const out = content(`<p><img src="${PNG}" width="320" height="200" alt="Logo aziendale"></p>`);
    const img = out.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('width')).toBe('320');
    expect(img!.getAttribute('height')).toBe('200');
    expect(img!.getAttribute('alt')).toBe('Logo aziendale');
  });

  it('immagine scritta da TipTap da sola in un paragrafo, con title', () => {
    const out = content(`<p>Prima</p><img src="${JPEG}" alt="" title="t"><p>Dopo</p>`);
    expect(out.querySelector('img')?.getAttribute('src')).toBe(JPEG);
  });

  it('tipo MIME in maiuscolo (DATA:IMAGE/PNG) resta comunque un\'immagine raster', () => {
    const src = PNG.replace('data:image/png', 'data:image/PNG');
    const out = content(`<img src="${src}">`);
    const got = out.querySelector('img')?.getAttribute('src') ?? '';
    // o tenuto com'e', o tolto: mai un src diverso
    expect([src, ''].includes(got) || got === null).toBe(true);
  });
});

describe('Home Page: cio\' che non e\' un\'immagine raster non passa (SXADV-6314)', () => {
  const srcOf = (html: string) => {
    const img = content(html).querySelector('img');
    return img?.getAttribute('src') ?? null;
  };

  it('data:image/svg+xml;base64 non sopravvive come src', () => {
    const svg = btoa('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
    const s = srcOf(`<img src="data:image/svg+xml;base64,${svg}">`);
    expect(s ?? '').not.toMatch(/svg/i);
  });

  it('data:image/svg+xml in chiaro non sopravvive come src', () => {
    const s = srcOf('<img src="data:image/svg+xml,%3Csvg%20onload%3Dalert(1)%3E%3C/svg%3E">');
    expect(s ?? '').not.toMatch(/svg/i);
  });

  it('javascript: non sopravvive come src', () => {
    const s = srcOf('<img src="javascript:alert(1)">');
    expect(s ?? '').not.toMatch(/javascript/i);
  });

  it('data:text/html non sopravvive come src', () => {
    const s = srcOf(`<img src="data:text/html;base64,${btoa('<script>alert(1)</script>')}">`);
    expect(s ?? '').not.toMatch(/text\/html/i);
  });

  it('onerror su un\'immagine valida viene tolto, l\'immagine resta', () => {
    const out = content(`<img src="${PNG}" onerror="alert(1)" onload="x()">`);
    const img = out.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe(PNG);
    expect(img!.getAttributeNames().filter((a) => a.toLowerCase().startsWith('on'))).toEqual([]);
  });

  it('onerror su un\'immagine con src non valido viene tolto', () => {
    const html = serverHtml('<img src="x" onerror="alert(1)">', HTML_POLICY.content);
    expect(html.toLowerCase()).not.toContain('onerror');
  });
});
