// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { sanitizeServerHtml, HTML_POLICY } from './serverHtml';

// SXADV-6305 — «nel banner il testo barrato si vede barrato nell'editor ma non
// in Home Page». L'editor dei banner (TipTap) scrive <s>; la Home Page passa il
// testo da sanitizeServerHtml. Contratto: il barrato, in tutte le sue grafie
// (<s>, <strike>, <del>), sopravvive in OGNI politica col suo contenuto; il
// resto della politica resta com'era (tag non ammessi -> solo testo, on* e
// javascript: tolti, <script> sparisce col contenuto).

const POLICIES = Object.keys(HTML_POLICY) as Array<keyof typeof HTML_POLICY>;

function parse(html: string): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d;
}

describe('sanitizeServerHtml: il barrato sopravvive in tutte le politiche (SXADV-6305)', () => {
  for (const pol of POLICIES) {
    for (const tag of ['s', 'strike', 'del']) {
      it(`politica ${pol}: <${tag}> resta col suo contenuto`, () => {
        const out = parse(sanitizeServerHtml(`<p>prima <${tag}>vecchio prezzo</${tag}> dopo</p>`, HTML_POLICY[pol]));
        const el = out.querySelector(tag);
        expect(el, `<${tag}> tolto dalla politica ${pol}: ${out.innerHTML}`).not.toBeNull();
        expect(el!.textContent).toBe('vecchio prezzo');
        expect(out.textContent).toBe('prima vecchio prezzo dopo');
      });
    }

    it(`politica ${pol}: il barrato scritto da TipTap dentro grassetto/paragrafo resta`, () => {
      const out = parse(sanitizeServerHtml('<p><strong><s>offerta scaduta</s></strong></p>', HTML_POLICY[pol]));
      expect(out.querySelector('s')?.textContent).toBe('offerta scaduta');
    });

    it(`politica ${pol}: un on* sul barrato viene tolto, il barrato resta`, () => {
      const out = parse(sanitizeServerHtml('<s onclick="alert(1)" onmouseover="x()">t</s>', HTML_POLICY[pol]));
      const s = out.querySelector('s');
      expect(s).not.toBeNull();
      expect(s!.getAttributeNames().filter((a) => a.toLowerCase().startsWith('on'))).toEqual([]);
    });

    it(`politica ${pol}: <script> sparisce col contenuto anche dentro un barrato`, () => {
      const out = parse(sanitizeServerHtml('<del>a<script>alert(1)</script>b</del>', HTML_POLICY[pol]));
      expect(out.querySelector('script')).toBeNull();
      expect(out.textContent).not.toContain('alert');
      expect(out.querySelector('del')?.textContent).toBe('ab');
    });

    it(`politica ${pol}: un tag non ammesso lascia il testo`, () => {
      const out = parse(sanitizeServerHtml('<s>x</s><marquee>scorre</marquee><form>modulo</form>', HTML_POLICY[pol]));
      expect(out.querySelector('marquee')).toBeNull();
      expect(out.querySelector('form')).toBeNull();
      expect(out.textContent).toBe('xscorremodulo');
    });

    it(`politica ${pol}: javascript: non sopravvive negli attributi-URL (href/src)`, () => {
      const html = '<a href="javascript:alert(1)">l</a><img src=" JavaScript:alert(2)"><s>t</s>';
      const out = sanitizeServerHtml(html, HTML_POLICY[pol]);
      for (const el of Array.from(parse(out).querySelectorAll('[href],[src]'))) {
        expect((el.getAttribute('href') ?? el.getAttribute('src') ?? '').toLowerCase()).not.toContain('javascript:');
      }
      expect(parse(out).querySelector('s')?.textContent).toBe('t');
    });

    it(`politica ${pol}: niente on* in tutto il risultato`, () => {
      const out = parse(sanitizeServerHtml('<b onclick="a()">b</b><img src="x.png" onerror="b()"><span onload="c()">s</span>', HTML_POLICY[pol]));
      for (const el of Array.from(out.querySelectorAll('*'))) {
        expect(el.getAttributeNames().filter((a) => a.toLowerCase().startsWith('on'))).toEqual([]);
      }
    });
  }
});
