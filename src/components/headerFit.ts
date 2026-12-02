import { useCallback, useLayoutEffect } from 'react';
import type { RefObject } from 'react';

/**
 * Testata che cede pezzi quando non ci sta (SXADV-5907.3).
 *
 * La testata e' una griglia a tre colonne (Shell.tsx): le laterali non scendono
 * sotto il proprio contenuto, quindi quando la finestra si stringe paga tutto la
 * colonna centrale, Azienda/Sede. Con Windows al 125% e lo zoom di Chrome a
 * 150% (1024px CSS) le due select arrivavano a 41px; a 175% la colonna centrale
 * andava a zero e Utente/Profilo ci finiva sopra. Il legacy, alle stesse
 * dimensioni, le legge per intero.
 *
 * Regola: Azienda/Sede si devono leggere per intero (fino alla larghezza piena
 * della select: oltre, i puntini restano come in SXADV-6137) e niente deve sbordare.
 * Quando non e' cosi', la testata cede i pezzi meno importanti, in quest'ordine,
 * finche' ci sta. Non soglie in pixel: lunghezza della ragione sociale, logo
 * dell'azienda, login e densita' del carattere cambiano lo spazio che serve, e
 * l'unica misura giusta e' quella della testata cosi' com'e'. Login, profilo e
 * release ceduti restano nel menu utente; il logo dell'azienda no (e' decoro).
 * Se nemmeno cedendo tutto ci sta (finestra molto stretta), la select resta
 * ristretta, ma niente si sovrappone piu'.
 */
export const HEADER_DROP_ORDER = ['release', 'logoaz', 'labels', 'logo', 'chip'] as const;

const overflows = (el: Element) => el.scrollWidth > el.clientWidth + 1;

/** True se la testata sta tutta: nessuna colonna trabocca, l'header nemmeno, e
 *  ogni select di contesto mostra il testo per intero. */
export function headerFits(header: HTMLElement): boolean {
  if (overflows(header)) return false;
  for (const col of Array.from(header.children)) {
    if (overflows(col)) return false;
  }
  for (const wrap of Array.from(header.querySelectorAll<HTMLElement>('.header-select-wrap'))) {
    const input = wrap.querySelector('input');
    if (!input || !overflows(input)) continue;
    // Testo troncato anche alla larghezza piena dichiarata (una ragione sociale
    // piu' lunga della select): cedere pezzi non lo allarga, quindi non conta.
    // Conta solo se la select e' stata ristretta per mancanza di posto.
    const declared = parseFloat(wrap.style.width);
    if (Number.isNaN(declared) || wrap.offsetWidth < declared - 1) return false;
  }
  return true;
}

/** Cede i pezzi di HEADER_DROP_ORDER in ordine, fermandosi al primo prefisso con
 *  cui la testata sta; se nulla basta, resta tutto ceduto. Riparte sempre da
 *  zero, cosi' quando lo spazio torna tornano anche i pezzi. */
export function fitHeader(header: HTMLElement): string[] {
  for (let n = 0; n <= HEADER_DROP_ORDER.length; n++) {
    const drop = HEADER_DROP_ORDER.slice(0, n);
    header.dataset.drop = drop.join(' ');
    if (headerFits(header)) return drop;
  }
  return [...HEADER_DROP_ORDER];
}

/** Rifa' il calcolo al montaggio, a ogni cambio di dimensione della testata e
 *  quando cambiano le deps (azienda/sede scelte, densita', dati di login: il
 *  testo da far stare). Cedere un pezzo non cambia la dimensione della testata,
 *  quindi l'osservatore non si rincorre: per questo osserva la testata e non le
 *  colonne, che invece cambiano proprio quando si cede. Ritorna il ricalcolo a
 *  mano, per quello che cambia larghezza senza cambiare la testata (un logo che
 *  finisce di caricarsi). */
export function useHeaderFit(ref: RefObject<HTMLElement | null>, deps: unknown[]): () => void {
  const refit = useCallback(() => { if (ref.current) fitHeader(ref.current); }, [ref]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    fitHeader(el);
    let cancelled = false;
    // Il carattere web arriva dopo il primo disegno e cambia le larghezze.
    // Anche dopo: un peso nuovo che arriva piu' tardi non cambia la testata.
    const onFonts = () => { if (!cancelled) fitHeader(el); };
    document.fonts?.ready?.then(onFonts).catch(() => {});
    document.fonts?.addEventListener?.('loadingdone', onFonts);
    const stop = () => { cancelled = true; document.fonts?.removeEventListener?.('loadingdone', onFonts); };
    if (typeof ResizeObserver === 'undefined') return stop;
    const ro = new ResizeObserver(() => fitHeader(el));
    ro.observe(el);
    return () => { stop(); ro.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, ...deps]);
  return refit;
}
