import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Spin,
  Typography,
} from 'antd';
import * as api from '../../services/api';
import { useFeedback } from '../../hooks/feedback';
import type { ErrorItem } from '../../types/ui';
import { RisultatoVista } from './RisultatoWidget';
import DateDellaRicerca from './DateDellaRicerca';
import type { CriterioData, SceltaData } from './DateDellaRicerca';
import { contaSoloIGruppi, oppostoDi, toniDi } from './risultato';
import type { OrdinaPer, Opzioni, Periodo, Risultato, Tono, Trasformazione, Verso } from './risultato';
import MultiSceltaSelect from '../MultiSceltaSelect';

/** Un gruppo che l'anteprima offre da escludere (`dashboard.Preview`, SALESCENDE E6). */
interface Candidato {
  k?: string;
  etichetta?: string;
}

const TONI: { value: Tono; label: string }[] = [
  { value: 'bene', label: 'una buona notizia' },
  { value: 'attenzione', label: 'da tenere d\'occhio' },
  { value: 'neutro', label: 'indifferente' },
];

/** Quello del widget che il pannello legge e riscrive. */
export interface WidgetDaModificare {
  idWidget: number;
  titolo?: string;
  forma?: string;
  intervalloMin?: number;
  trasformazione?: Trasformazione | null;
  opzioni?: Opzioni | null;
  /** Il dettaglio della lista: quello che apre il clic se il campo resta vuoto. */
  dettaglioPredefinito?: string | null;
  /** Il campo «Apri il dettaglio con» c'e' solo per un amministratore (SXADV-6127). */
  sceltaDettaglio?: boolean;
  /** Da quali aziende vengono i risultati adesso, e se la lista dipende dall'azienda. */
  ambito?: { modo?: string; codici?: string[]; possibile?: boolean } | null;
  /** `vista` c'e' sulle colonne prese dal dettaglio (SXADV-6001.1c). */
  colonne?: Array<{ item?: string; etichetta?: string; tipo?: string | null; vista?: string | null; azione?: boolean }>;
  /** Chi lo vede nel catalogo e se arriva da solo (CONDIVISIONE H2). */
  condivisione?: { ambito?: string; mandato?: boolean } | null;
  /** SXADV-6105.1: le date della ricerca e come si muovono adesso (le ferme non ci sono). */
  criteriData?: CriterioData[];
  date?: Record<string, { modo?: string; giorni?: number }> | null;
}

interface Props {
  widget: WidgetDaModificare | null;
  /** Le aziende su cui l'utente puo' entrare (SXADV-6000), da dashboard.Get. */
  aziende?: Array<{ codice: string; descrizione?: string }>;
  sid: string;
  onClose: () => void;
  /** Il salvataggio e' andato: chi apre il pannello rilegge e aggiorna. */
  onSalvato: (idWidget: number, titolo: string) => void;
  /** Chi guarda puo' condividere (privilegio dashboard.condividi), e le sedi dell'azienda. */
  puoCondividere?: boolean;
  sedi?: Array<{ codice: string; descrizione?: string | null }>;
}

/** Lo stato del pannello: un campo per scelta, la trasformazione si compone da qui. */
interface Bozza {
  titolo: string;
  forma: 'list' | 'kpi' | 'bar';
  gruppo: string | null;
  /**
   * SXADV-6042: il periodo della colonna data di raggruppamento. null = non scelto: su un
   * widget salvato prima vale il giorno e non si scrive, cosi' un Salva che non lo tocca
   * lascia la trasformazione com'era.
   */
  periodo: Periodo | null;
  agg: string;
  col: string | null;
  /** SXADV-6114: l'ordine dei gruppi; desc + valore = quello di sempre. */
  verso: Verso;
  ordinaPer: OrdinaPer;
  /**
   * SXADV-6042: il secondo criterio, a parita' di valore: la colonna di raggruppamento in
   * questo verso. Crescente = quello di sempre. Conta solo ordinando sul valore.
   */
  pariVerso: Verso;
  conFiltro: boolean;
  op: string;
  valore: number | null;
  outAgg: string;
  topN: number;
  resto: string;
  sale: Tono;
  scende: Tono;
  /** Le chiavi dei gruppi tolti dal calcolo (SALESCENDE E8). */
  escludi: string[];
  /** La vista che apre il clic su una riga; vuota = quella della lista. */
  vistaDettaglio: string;
  /** SXADV-6000: da quali aziende prendere i risultati. */
  ambito: 'corrente' | 'scelte' | 'tutte';
  aziendeScelte: string[];
  intervallo: number;
  /** Condivisione: privato | azienda | sede:<codice>, e se arriva da solo nelle Home. */
  condivisione: string;
  mandato: boolean;
  /** SXADV-6001.1c: le colonne prese dal dettaglio, tutte (nomi degli item). */
  colonneDettaglio: string[];
  /** SXADV-6105.1: chiave del criterio data -> come si muove. */
  date: Record<string, SceltaData>;
}

/** Un campo del dettaglio da offrire come colonna (dashboard.ColonneDettaglio, D3). */
interface CampoDettaglio {
  item: string;
  etichetta?: string;
  tipo?: string | null;
  aggiunta?: boolean;
}

/**
 * Le date come sono salvate, una voce per ogni criterio data: chi non c'e' fra le
 * scelte e' fermo. I giorni partono da 30, come in «Aggiungi alla dashboard».
 */
const dateDi = (w: WidgetDaModificare): Record<string, SceltaData> => {
  const out: Record<string, SceltaData> = {};
  for (const c of w.criteriData || []) {
    const d = w.date?.[c.chiave];
    out[c.chiave] = {
      modo: d?.modo || 'fissa',
      giorni: typeof d?.giorni === 'number' && d.giorni > 0 ? d.giorni : 30,
    };
  }
  return out;
};

/** Stessa scelta? I giorni contano solo per «oggi meno N giorni». */
const stesseDate = (a: Record<string, SceltaData>, b: Record<string, SceltaData>) =>
  Object.keys(a).length === Object.keys(b).length
  && Object.keys(a).every((k) => !!b[k] && a[k].modo === b[k].modo
    && (a[k].modo !== 'oggiMenoGiorni' || a[k].giorni === b[k].giorni));

/** Le colonne del dettaglio gia' nel widget, nell'ordine in cui ci sono. */
const dettaglioDi = (w: WidgetDaModificare) =>
  (w.colonne || []).filter((c) => !!c.vista && !!c.item).map((c) => c.item as string);

const stessiNomi = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

const MSG_COLONNA = 'Indicare la colonna per la quale eseguire il calcolo';
/** Somma, media, minimo e massimo hanno bisogno di una colonna; la lista non calcola. */
const mancaLaColonna = (b: Pick<Bozza, 'forma' | 'agg' | 'col'>) =>
  b.forma !== 'list' && b.agg !== 'count' && !b.col;

const AGGREGATI = [
  { value: 'count', label: 'conteggio delle righe' },
  { value: 'sum', label: 'somma' },
  { value: 'avg', label: 'media' },
  { value: 'min', label: 'minimo' },
  { value: 'max', label: 'massimo' },
];
const PERIODI: { value: Periodo; label: string }[] = [
  { value: 'anno', label: 'anno' },
  { value: 'semestre', label: 'semestre' },
  { value: 'trimestre', label: 'trimestre' },
  { value: 'mese', label: 'mese' },
  { value: 'giorno', label: 'giorno (data completa)' },
];
const periodoDi = (v: unknown): Periodo | null =>
  PERIODI.some((p) => p.value === v) ? (v as Periodo) : null;
/** Una colonna data: il tipo e' il controllo della lista (Date, Timestamp). */
const eData = (tipo: string | null | undefined) => /^(date|datetime|timestamp)$/i.test(tipo || '');
/**
 * Su una colonna di soli giorni (Date) un widget senza periodo raggruppa gia' per giorno:
 * nessun periodo e «giorno» sono la stessa cosa. Su una data con l'ora no: senza periodo
 * il gruppo e' l'istante esatto.
 */
const soloGiorno = (tipo: string | null | undefined) => /^date$/i.test(tipo || '');

const VERSI: { value: Verso; label: string }[] = [
  { value: 'desc', label: 'Decrescente' },
  { value: 'asc', label: 'Crescente' },
];

const OPERATORI = ['>', '>=', '<', '<=', '=', '!='].map((o) => ({ value: o, label: o }));
const INTERVALLI = [15, 30, 60, 120, 240, 480, 1440].map((m) => ({
  value: m,
  label: m < 60 ? `${m} minuti` : m === 60 ? '1 ora' : m === 1440 ? '1 giorno' : `${m / 60} ore`,
}));

/** Dal widget salvato ai campi del pannello. */
const daWidget = (w: WidgetDaModificare): Bozza => {
  const t = w.trasformazione || {};
  const forma = w.forma === 'kpi' || w.forma === 'bar' ? w.forma : 'list';
  const having = t.having && t.having.op ? t.having : null;
  const val = having ? Number(having.value) : NaN;
  return {
    titolo: w.titolo || '',
    forma,
    gruppo: (t.group || [])[0] || null,
    periodo: (t.group || [])[0] ? periodoDi(t.periodo) : null,
    agg: t.agg || 'count',
    col: t.col || null,
    verso: t.ordina?.verso === 'asc' ? 'asc' : 'desc',
    ordinaPer: t.ordina?.per === 'gruppo' ? 'gruppo' : 'valore',
    pariVerso:
      Array.isArray(t.ordina?.poi) &&
      t.ordina.poi[0]?.per === 'gruppo' &&
      t.ordina.poi[0]?.verso === 'desc'
        ? 'desc'
        : 'asc',
    conFiltro: !!having,
    op: (having && having.op) || '>',
    valore: Number.isFinite(val) ? val : 0,
    outAgg: t.outAgg || 'count',
    topN: t.topN || 10,
    resto: t.resto || 'altri',
    ...toniDi(w.opzioni),
    escludi: Array.isArray(t.escludi) ? t.escludi.filter((k) => typeof k === 'string') : [],
    vistaDettaglio: typeof w.opzioni?.vistaDettaglio === 'string' ? w.opzioni.vistaDettaglio : '',
    ambito:
      w.opzioni?.aziende?.modo === 'scelte' || w.opzioni?.aziende?.modo === 'tutte'
        ? w.opzioni.aziende.modo
        : 'corrente',
    aziendeScelte: Array.isArray(w.opzioni?.aziende?.codici) ? [...w.opzioni.aziende.codici] : [],
    intervallo: w.intervalloMin || 60,
    condivisione: w.condivisione?.ambito || 'privato',
    mandato: !!w.condivisione?.mandato,
    colonneDettaglio: dettaglioDi(w),
    date: dateDi(w),
  };
};

/**
 * Dai campi alla trasformazione del contratto. Solo quello che la forma usa: un
 * `outAgg` salvato su un grafico a barre non farebbe danni, ma farebbe credere a chi
 * rilegge il JSON che conti qualcosa.
 */
const trasformazioneDa = (b: Bozza): Trasformazione | null => {
  if (b.forma === 'list') return null;
  const t: Trasformazione = { agg: b.agg };
  if (b.gruppo) t.group = [b.gruppo];
  if (b.gruppo && b.periodo) t.periodo = b.periodo;
  if (b.agg !== 'count' && b.col) t.col = b.col;
  // SXADV-6114: solo se non e' l'ordine di sempre, cosi' il widget che non lo cambia
  // resta con la trasformazione di prima.
  // SXADV-6042: il secondo criterio («A parità») solo se non e' quello di sempre
  // (crescente) e solo ordinando sul valore: sulla colonna di raggruppamento non ci sono
  // pareggi.
  const pariDesc = b.ordinaPer === 'valore' && b.pariVerso === 'desc';
  if (b.gruppo && (b.verso !== 'desc' || b.ordinaPer !== 'valore' || pariDesc))
    t.ordina = {
      verso: b.verso,
      per: b.ordinaPer,
      ...(pariDesc ? { poi: [{ per: 'gruppo' as const, verso: 'desc' as const }] } : {}),
    };
  // Con la casella spuntata e il valore cancellato il filtro NON sparisce in silenzio:
  // va al server senza valore, e l'anteprima e il salvataggio dicono che manca.
  if (b.gruppo && b.conFiltro)
    t.having = { op: b.op, value: b.valore === null ? '' : b.valore };
  if (b.forma === 'kpi' && b.gruppo) t.outAgg = b.outAgg;
  if (b.gruppo && b.escludi.length) t.escludi = [...b.escludi];
  if (b.forma === 'bar') {
    t.topN = b.topN;
    t.resto = b.resto;
  }
  return t;
};

/**
 * Le opzioni da salvare: `sale` solo per il numero, la vista di dettaglio solo se
 * scritta. Le chiavi che il pannello non conosce restano come erano: il server le
 * conserva, e un Salva da qui non deve cancellarle. Vuote = stringa vuota, come
 * prima: il server salva NULL.
 */
const opzioniDa = (
  b: Bozza,
  prima: Opzioni | null | undefined,
  ambitoPossibile = true,
): string => {
  const o: Opzioni = { ...(prima || {}) };
  delete o.sale;
  delete o.scende;
  delete o.vistaDettaglio;
  delete o.aziende;
  if (b.forma === 'kpi') {
    o.sale = b.sale;
    o.scende = b.scende;
  }
  const vista = b.vistaDettaglio.trim();
  if (vista) o.vistaDettaglio = vista;
  // Su una lista che non dipende dall'azienda l'ambito non si manda: il server lo
  // rifiuterebbe, e chi cambia solo il titolo resterebbe bloccato.
  if (ambitoPossibile && b.ambito === 'tutte') o.aziende = { modo: 'tutte' };
  else if (ambitoPossibile && b.ambito === 'scelte')
    o.aziende = { modo: 'scelte', codici: b.aziendeScelte };
  return Object.keys(o).length ? JSON.stringify(o) : '';
};

/** Perche' le barre non si possono scegliere, o null. */
const motivoNoBarre = (b: Bozza) => (b.gruppo ? null : 'serve un raggruppamento');

/**
 * SXADV-62 · G10, il pannello «Modifica widget».
 *
 * <p>Tutto quello che si vede nell'anteprima lo calcola il server
 * (`dashboard.Preview`, sulle righe salvate della fotografia): il pannello compone la
 * trasformazione dai campi e la manda, niente di piu'. Il salvataggio
 * (`dashboard.Save`) non tocca la fotografia: il numero esatto arriva con
 * l'aggiornamento che chi apre il pannello lancia subito dopo.
 */
const ModificaWidget: React.FC<Props> = ({
  widget, aziende, sid, onClose, onSalvato, puoCondividere, sedi,
}) => {
  const feedback = useFeedback();
  const [bozza, setBozza] = useState<Bozza | null>(null);
  const [anteprima, setAnteprima] = useState<Risultato | null>(null);
  /** I gruppi dell'ultima anteprima fra cui scegliere quelli da escludere (E6). */
  const [candidati, setCandidati] = useState<Candidato[]>([]);
  const [erroreAnteprima, setErroreAnteprima] = useState<string | null>(null);
  const [calcolando, setCalcolando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erroreSalva, setErroreSalva] = useState<string | null>(null);
  /** Numero dell'ultima anteprima chiesta: le risposte arrivate tardi si scartano. */
  const richiesta = useRef(0);
  /** Il pannello e' aperto su QUESTO widget: dopo la chiusura niente piu' risposte. */
  const [colonnaMancante, setColonnaMancante] = useState(false);
  const aperto = useRef<number | null>(null);
  /**
   * I campi del dettaglio da offrire come colonne (6001.1c); null finche' non arrivano,
   * `vista` null se la lista non ha un dettaglio.
   */
  const [dettaglio, setDettaglio] = useState<{ vista: string | null; candidati: CampoDettaglio[] } | null>(null);

  useEffect(() => {
    aperto.current = widget ? widget.idWidget : null;
    richiesta.current++;
    setBozza(widget ? daWidget(widget) : null);
    setAnteprima(null);
    setCandidati([]);
    setColonnaMancante(false);
    setErroreAnteprima(null);
    setErroreSalva(null);
    setSalvando(false);
    setCalcolando(false);
    setDettaglio(null);
    if (!widget) return;
    const id = widget.idWidget;
    api.postAction2('dashboard.ColonneDettaglio', { sid, idWidget: String(id) })
      .then((r) => {
        const resp = r as unknown as Record<string, unknown>;
        if (aperto.current !== id || resp.esito !== 'ok') return;
        setDettaglio({
          vista: typeof resp.vista === 'string' ? resp.vista : null,
          candidati: Array.isArray(resp.candidati) ? (resp.candidati as CampoDettaglio[]) : [],
        });
      })
      // Senza l'elenco la sezione non compare: il resto del pannello funziona.
      .catch(() => undefined);
  }, [widget, sid]);

  /** C'e' un'anteprima in volo, e quale aspetta di partire dopo di lei. */
  const inVolo = useRef(false);
  const prossima = useRef<{ mia: number; id: number; forma: string; testo: string } | null>(null);

  const pompa = async () => {
    inVolo.current = true;
    try {
      while (prossima.current) {
        const { mia, id, forma, testo } = prossima.current;
        prossima.current = null;
        // superata da un cambio arrivato mentre aspettava: non si chiede nemmeno
        if (mia !== richiesta.current || aperto.current !== id) continue;
        try {
          const resp = (await api.postAction2('dashboard.Preview', {
            sid,
            idWidget: String(id),
            forma,
            trasformazione: testo,
          })) as unknown as Record<string, unknown>;
          if (mia !== richiesta.current || aperto.current !== id) continue;
          if (resp.esito === 'ok' && resp.risultato) {
            setAnteprima(resp.risultato as Risultato);
            // Una risposta senza candidati (filtro sui gruppi a meta') non cancella quelli
            // che ci sono: il raggruppamento e' lo stesso, li azzera solo un cambio di gruppo.
            if (Array.isArray(resp.candidati) && resp.candidati.length)
              setCandidati(resp.candidati as Candidato[]);
            setErroreAnteprima(null);
          } else {
            const errors = resp.errors as ErrorItem[] | undefined;
            setAnteprima(null);
            setErroreAnteprima(
              String(
                resp.messaggio ||
                  (errors && errors[0] && errors[0].message) ||
                  'L\'anteprima non si e\' potuta calcolare.'
              )
            );
          }
        } catch (e) {
          if (mia !== richiesta.current || aperto.current !== id) continue;
          setAnteprima(null);
          setErroreAnteprima(
            e instanceof Error ? e.message : 'L\'anteprima non si e\' potuta calcolare.'
          );
        }
        if (mia === richiesta.current && aperto.current === id) setCalcolando(false);
      }
    } finally {
      inVolo.current = false;
    }
  };

  /**
   * Le colonne fra cui scegliere nella trasformazione: quelle della lista, poi quelle del
   * dettaglio come sono scelte ADESSO nel pannello, anche se non ancora salvate (D7).
   */
  const sceltiDettaglio = bozza?.colonneDettaglio;
  const colonne = useMemo(() => {
    const scelti = sceltiDettaglio || [];
    const out = (widget?.colonne || [])
      // I comandi della lista non sono dati: non si raggruppa ne' si somma su un pulsante
      // (SXADV-6100.1).
      .filter((c) => c.item && !c.azione && (!c.vista || scelti.includes(c.item)))
      .map((c) => ({
        value: c.item as string,
        label: c.etichetta || c.item,
        tipo: c.tipo || '',
      }));
    for (const nome of scelti)
      if (!out.some((c) => c.value === nome)) {
        const c = dettaglio?.candidati.find((x) => x.item === nome);
        out.push({ value: nome, label: c?.etichetta || nome, tipo: c?.tipo || '' });
      }
    return out;
  }, [widget, sceltiDettaglio, dettaglio]);
  /**
   * Colonne scelte ma non ancora nella fotografia: un calcolo che le usa non ha righe su
   * cui fare l'anteprima finche' non si salva e si aggiorna.
   */
  const nonSalvate = useMemo(() => {
    const salvate = new Set((widget?.colonne || []).map((c) => c.item));
    return (sceltiDettaglio || []).filter((n) => !salvate.has(n));
  }, [widget, sceltiDettaglio]);
  /**
   * La colonna da sommare negli esempi: un importo o un numero, mai una data o un
   * testo. Il tipo e' il controllo della lista (ExtMoney, ...). Fra gli importi si
   * preferisce il «Saldo», che sulle liste di saldi e' quello che si guarda; se no
   * l'ultimo, che nelle liste e' di norma il totale.
   */
  const numeriche = colonne.filter((c) => /money|number|numeric|decimal|integer|double|importo/i.test(c.tipo));
  const daSommare =
    numeriche.find((c) => /saldo/i.test(String(c.label)))?.value ||
    numeriche[numeriche.length - 1]?.value ||
    null;
  /** Il raggruppamento degli esempi: la prima colonna che non e' un numero. */
  const daRaggruppare =
    colonne.find((c) => !numeriche.includes(c) && !/date|data/i.test(c.tipo))?.value ||
    colonne[0]?.value ||
    null;

  const trasformazione = bozza ? trasformazioneDa(bozza) : null;
  /**
   * SXADV-6114: le colonne su cui ordinare sono le due del risultato raggruppato: il
   * calcolo («Totale doc. (somma)») e la colonna di raggruppamento («Data doc.»). Le altre
   * colonne della lista nei gruppi non ci sono piu'.
   */
  const opzioniOrdina: { value: OrdinaPer; label: string }[] = (() => {
    if (!bozza) return [];
    const nomeAgg = AGGREGATI.find((a) => a.value === bozza.agg)?.label || bozza.agg;
    const colCalc = colonne.find((c) => c.value === bozza.col)?.label;
    const calcolo = bozza.agg === 'count' ? nomeAgg : colCalc ? `${colCalc} (${nomeAgg})` : nomeAgg;
    const gruppo = colonne.find((c) => c.value === bozza.gruppo)?.label || bozza.gruppo || '';
    return [
      { value: 'valore', label: String(calcolo) },
      { value: 'gruppo', label: String(gruppo) },
    ];
  })();
  // Le scelte per «Escludi i gruppi»: i candidati dell'anteprima, piu' i gruppi gia'
  // esclusi che fra i candidati non ci sono (col testo noto, o la chiave).
  const opzioniEscludi = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    const visti = new Set<string>();
    const nome = (k: string, etichetta?: string | null) =>
      etichetta ? etichetta : k ? k : '(vuoto)';
    for (const c of candidati) {
      const k = typeof c.k === 'string' ? c.k : '';
      if (visti.has(k)) continue;
      visti.add(k);
      out.push({ value: k, label: nome(k, c.etichetta) });
    }
    for (const k of bozza?.escludi || []) {
      if (visti.has(k)) continue;
      visti.add(k);
      const noto = (anteprima?.esclusi || []).find((e) => e.k === k);
      out.push({ value: k, label: nome(k, noto?.etichetta) });
    }
    return out;
  }, [candidati, bozza?.escludi, anteprima]);
  const chiaveAnteprima = bozza ? `${bozza.forma}|${JSON.stringify(trasformazione)}` : '';
  const anteprimaDopo = !!trasformazione && (
    (trasformazione.group || []).some((g) => nonSalvate.includes(g))
    || (!!trasformazione.col && nonSalvate.includes(trasformazione.col)));

  // L'anteprima si chiede con un attimo di attesa: chi scrive un valore non deve far
  // partire un calcolo a ogni cifra.
  useEffect(() => {
    if (!widget || !bozza) return;
    if (!trasformazione || anteprimaDopo) {
      richiesta.current++;
      setAnteprima(null);
      setErroreAnteprima(null);
      setCalcolando(false);
      return;
    }
    const mia = ++richiesta.current;
    const id = widget.idWidget;
    const forma = bozza.forma;
    const testo = JSON.stringify(trasformazione);
    setCalcolando(true);
    const timer = setTimeout(() => {
      // Una richiesta sola in volo: se ce n'e' gia' una, questa aspetta il suo turno
      // e parte solo se nel frattempo non ne e' arrivata una piu' nuova. Chi cambia
      // tre campi di fila non accoda tre calcoli sulla fotografia.
      prossima.current = { mia, id, forma, testo };
      if (!inVolo.current) void pompa();
    }, 350);
    return () => clearTimeout(timer);
    // la chiave riassume bozza.forma e la trasformazione: e' l'unica cosa che conta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chiaveAnteprima, anteprimaDopo, widget, sid]);

  const cambia = (p: Partial<Bozza>) => {
    // SXADV-6042: una colonna data nuova parte dal giorno, scritto; le altre non hanno periodo.
    if (p.gruppo !== undefined && p.gruppo !== bozza?.gruppo && p.periodo === undefined)
      p = { ...p, periodo: p.gruppo && eData(colonne.find((c) => c.value === p.gruppo)?.tipo) ? 'giorno' : null };
    // Il periodo cambiato cambia le chiavi dei gruppi: esclusi e candidati non valgono piu'.
    // Nessun periodo e giorno danno gli stessi gruppi.
    const giornoImplicito = soloGiorno(colonne.find((c) => c.value === bozza?.gruppo)?.tipo);
    const comeGiorno = (v: Periodo | null) => (v === null && giornoImplicito ? 'giorno' : v);
    const altroPeriodo = p.periodo !== undefined && !!bozza && p.gruppo === undefined
      && comeGiorno(p.periodo) !== comeGiorno(bozza.periodo);
    // I candidati sono valori della colonna di prima: non si offrono sul gruppo nuovo.
    if ((p.gruppo !== undefined && p.gruppo !== bozza?.gruppo) || altroPeriodo) setCandidati([]);
    setBozza((b) => {
      if (!b) return b;
      const n = { ...b, ...p };
      if (altroPeriodo && p.escludi === undefined) n.escludi = [];
      // Cambiare «sale» porta «scende» all'opposto; dopo, «scende» si sceglie da se'.
      if (p.sale !== undefined && p.scende === undefined) n.scende = oppostoDi(p.sale);
      // Le chiavi escluse sono valori della colonna di raggruppamento: cambiata quella,
      // non vogliono piu' dire niente.
      if (p.agg !== undefined) setColonnaMancante(false);
      if (p.gruppo !== undefined && p.gruppo !== b.gruppo && p.escludi === undefined)
        n.escludi = [];
      // Le barre senza raggruppamento non esistono: se si toglie il gruppo si torna al
      // numero invece di lasciare una scelta che il server rifiuterebbe.
      if (n.forma === 'bar' && !n.gruppo) n.forma = 'kpi';
      return n;
    });
  };

  /** Gli esempi riempiono i campi e basta: salvare resta una scelta. */
  const esempio = (quale: 'rosso' | 'totale' | 'barre') => {
    if (!bozza) return;
    const primo = daRaggruppare;
    const numerica = daSommare;
    if (quale === 'rosso')
      cambia({ forma: 'kpi', gruppo: bozza.gruppo || primo, agg: 'sum', col: numerica,
        conFiltro: true, op: '>', valore: 0, outAgg: 'count' });
    else if (quale === 'totale')
      cambia({ forma: 'kpi', gruppo: null, agg: 'sum', col: numerica, conFiltro: false });
    else
      cambia({ forma: 'bar', gruppo: bozza.gruppo || primo, agg: 'sum', col: numerica,
        conFiltro: false, topN: 10, resto: 'altri' });
  };

  const salva = async () => {
    if (!widget || !bozza || salvando) return;
    if (!bozza.titolo.trim()) {
      setErroreSalva('Il titolo non puo\' essere vuoto.');
      return;
    }
    // SXADV-6110.1: il messaggio in finestra, perche' quello in fondo al pannello non si vede.
    if (mancaLaColonna(bozza)) {
      setColonnaMancante(true);
      feedback.warning(MSG_COLONNA);
      return;
    }
    const id = widget.idWidget;
    setSalvando(true);
    setErroreSalva(null);
    try {
      // La condivisione si salva a parte (dashboard.Condividi), solo se e' cambiata, e PRIMA
      // della definizione: un rifiuto non lascia salvato a meta' (CONDIVISIONE U3).
      const prima = widget.condivisione?.ambito || 'privato';
      const mandato = bozza.condivisione !== 'privato' && bozza.mandato;
      if (puoCondividere
        && (bozza.condivisione !== prima || mandato !== !!widget.condivisione?.mandato)) {
        const c = (await api.postAction2('dashboard.Condividi', {
          sid,
          idWidget: String(id),
          ambito: bozza.condivisione,
          mandato: mandato ? '1' : '0',
        })) as unknown as Record<string, unknown>;
        if (c.esito !== 'ok') {
          if (aperto.current === id)
            setErroreSalva(String(c.messaggio || 'La condivisione non e\' stata salvata.'));
          return;
        }
      }
      const resp = (await api.postAction2('dashboard.Save', {
        sid,
        idWidget: String(id),
        titolo: bozza.titolo.trim(),
        forma: bozza.forma,
        trasformazione: trasformazione ? JSON.stringify(trasformazione) : '',
        opzioni: opzioniDa(bozza, widget.opzioni, widget.ambito?.possibile !== false),
        intervalloMin: String(bozza.intervallo),
        // Solo se la scelta e' cambiata: assente, il server non tocca le colonne (D4).
        ...(stessiNomi(bozza.colonneDettaglio, dettaglioDi(widget))
          ? {}
          : { colonneDettaglio: JSON.stringify(bozza.colonneDettaglio) }),
        // SXADV-6105.1: anche le date, solo se cambiate: assenti, il server non le tocca.
        ...(stesseDate(bozza.date, dateDi(widget)) ? {} : { date: JSON.stringify(bozza.date) }),
      })) as unknown as Record<string, unknown>;
      if (resp.esito === 'ok') {
        // Anche a pannello gia' chiuso: il server ha salvato, e la Home deve mostrarlo.
        // Tacerlo farebbe credere di aver annullato una modifica che invece c'e'.
        onSalvato(id, bozza.titolo.trim());
        return;
      }
      if (aperto.current !== id) return;
      const errors = resp.errors as ErrorItem[] | undefined;
      setErroreSalva(
        String(
          resp.messaggio ||
            (errors && errors[0] && errors[0].message) ||
            'Il widget non e\' stato salvato.'
        )
      );
    } catch (e) {
      if (aperto.current !== id) return;
      feedback.failure(e);
    } finally {
      if (aperto.current === id) setSalvando(false);
    }
  };

  const noBarre = bozza ? motivoNoBarre(bozza) : null;

  return (
    <Drawer
      title="Modifica widget"
      placement="right"
      size={460}
      open={!!widget}
      onClose={onClose}
      destroyOnHidden
      footer={
        <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="primary" onClick={() => void salva()} loading={salvando}>
            Salva
          </Button>
          <Button onClick={onClose}>Annulla</Button>
        </Space>
      }
    >
      {bozza ? (
        <Form layout="vertical" size="small" className="dash-modifica">
          <Form.Item label="Titolo" required>
            <Input
              value={bozza.titolo}
              maxLength={100}
              onChange={(e) => cambia({ titolo: e.target.value })}
              aria-label="Titolo"
            />
          </Form.Item>

          <Form.Item label="Esempi rapidi">
            <Space wrap size={4}>
              <Button size="small" onClick={() => esempio('rosso')}>
                Gruppi con valore &gt; 0
              </Button>
              <Button size="small" onClick={() => esempio('totale')}>
                Somma di una colonna
              </Button>
              <Button size="small" onClick={() => esempio('barre')}>
                Somma per gruppo, a barre
              </Button>
            </Space>
          </Form.Item>

          <Form.Item label="Forma">
            <Radio.Group
              value={bozza.forma}
              onChange={(e) => cambia({ forma: e.target.value })}
              optionType="button"
              aria-label="Forma"
            >
              <Radio.Button value="list">Lista</Radio.Button>
              <Radio.Button value="kpi">Numero</Radio.Button>
              <Radio.Button value="bar" disabled={!!noBarre}>
                Barre
              </Radio.Button>
            </Radio.Group>
            {noBarre ? (
              <Typography.Text type="secondary" className="dash-modifica-motivo">
                {' '}Barre: {noBarre}
              </Typography.Text>
            ) : null}
          </Form.Item>

          {dettaglio && (dettaglio.vista || dettaglio.candidati.length > 0) ? (
            <Form.Item
              label="Colonne dal dettaglio"
              extra="Campi della scheda di dettaglio che la lista non mostra: si aggiungono in fondo e si riempiono col prossimo aggiornamento."
            >
              <MultiSceltaSelect
                value={bozza.colonneDettaglio}
                onChange={(v: string[]) => {
                  // Una colonna del dettaglio tolta non resta scelta nel calcolo: il
                  // server rifiuterebbe il Salva, e l'anteprima girerebbe su di lei.
                  const tolte = bozza.colonneDettaglio.filter((n) => !v.includes(n));
                  const p: Partial<Bozza> = { colonneDettaglio: v };
                  if (bozza.gruppo && tolte.includes(bozza.gruppo)) p.gruppo = null;
                  if (bozza.col && tolte.includes(bozza.col)) p.col = null;
                  cambia(p);
                }}
                options={dettaglio.candidati.map((c) => ({ value: c.item, label: c.etichetta || c.item }))}
                optionFilterProp="label"
                placeholder="nessuna"
                maxCount={20}
                aria-label="Colonne dal dettaglio"
              />
            </Form.Item>
          ) : dettaglio ? (
            <Typography.Paragraph type="secondary" className="dash-modifica-motivo">
              La lista non ha una scheda di dettaglio da cui prendere altre colonne.
            </Typography.Paragraph>
          ) : null}

          {bozza.forma === 'list' ? (
            <Typography.Text type="secondary">
              La lista mostra le righe della ricerca, come sono.
            </Typography.Text>
          ) : (
            <>
              <Form.Item label="Raggruppa per">
                <Select
                  value={bozza.gruppo ?? ''}
                  onChange={(v) => cambia({ gruppo: v || null })}
                  options={[{ value: '', label: 'nessuno' }, ...colonne]}
                  aria-label="Raggruppa per"
                />
              </Form.Item>
              {bozza.gruppo
                && (bozza.periodo || eData(colonne.find((c) => c.value === bozza.gruppo)?.tipo)) ? (
                <Form.Item label="Periodo">
                  <Select
                    // Senza periodo su una data con l'ora i gruppi sono gli istanti: la select
                    // non finge «giorno», che cosi' si puo' anche scegliere.
                    value={bozza.periodo
                      ?? (soloGiorno(colonne.find((c) => c.value === bozza.gruppo)?.tipo) ? 'giorno' : undefined)}
                    placeholder="data e ora esatte"
                    onChange={(v: Periodo) => cambia({ periodo: v })}
                    options={PERIODI}
                    aria-label="Periodo"
                  />
                </Form.Item>
              ) : null}
              <Form.Item label="Calcola">
                <Space.Compact style={{ width: '100%' }}>
                  <Select
                    value={bozza.agg}
                    onChange={(v) => cambia({ agg: v })}
                    options={AGGREGATI}
                    style={{ width: '45%' }}
                    aria-label="Calcola"
                  />
                  {bozza.agg !== 'count' ? (
                    <Select
                      value={bozza.col ?? undefined}
                      placeholder="su quale colonna"
                      status={colonnaMancante && !bozza.col ? 'error' : undefined}
                      onChange={(v) => {
                        setColonnaMancante(false);
                        cambia({ col: v });
                      }}
                      options={colonne}
                      style={{ width: '55%' }}
                      aria-label="Su quale colonna"
                    />
                  ) : null}
                </Space.Compact>
              </Form.Item>
              {bozza.gruppo ? (
                <Form.Item label="Ordina">
                  <Space.Compact style={{ width: '100%' }}>
                    <Select
                      value={bozza.verso}
                      onChange={(v: Verso) => cambia({ verso: v })}
                      options={VERSI}
                      style={{ width: '45%' }}
                      aria-label="Tipo di ordinamento"
                    />
                    <Select
                      value={bozza.ordinaPer}
                      onChange={(v: OrdinaPer) => cambia({ ordinaPer: v })}
                      options={opzioniOrdina}
                      style={{ width: '55%' }}
                      aria-label="Colonna di ordinamento"
                    />
                  </Space.Compact>
                </Form.Item>
              ) : null}
              {bozza.gruppo && bozza.ordinaPer === 'valore' ? (
                <Form.Item label="A parità">
                  <Space.Compact style={{ width: '100%' }}>
                    <Select
                      value={bozza.pariVerso}
                      onChange={(v: Verso) => cambia({ pariVerso: v })}
                      options={VERSI}
                      style={{ width: '45%' }}
                      aria-label="Verso a parità"
                    />
                    <Select
                      value="gruppo"
                      disabled
                      options={opzioniOrdina.filter((o) => o.value === 'gruppo')}
                      style={{ width: '55%' }}
                      aria-label="Colonna a parità"
                    />
                  </Space.Compact>
                </Form.Item>
              ) : null}
              {bozza.gruppo ? (
                <Form.Item label="Tieni solo i gruppi con">
                  <Space.Compact style={{ width: '100%' }}>
                    <Checkbox
                      checked={bozza.conFiltro}
                      onChange={(e) => cambia({ conFiltro: e.target.checked })}
                      aria-label="Filtra i gruppi"
                      style={{ alignSelf: 'center', marginRight: 8 }}
                    />
                    <Select
                      value={bozza.op}
                      disabled={!bozza.conFiltro}
                      onChange={(v) => cambia({ op: v })}
                      options={OPERATORI}
                      style={{ width: 80 }}
                      aria-label="Confronto"
                    />
                    <InputNumber
                      controls={false}
                      value={bozza.valore}
                      disabled={!bozza.conFiltro}
                      onChange={(v) => cambia({ valore: v === null ? null : Number(v) })}
                      decimalSeparator=","
                      style={{ flex: 1 }}
                      aria-label="Valore del filtro"
                    />
                  </Space.Compact>
                </Form.Item>
              ) : null}
              {bozza.gruppo ? (
                <Form.Item
                  label="Escludi i gruppi"
                  extra="Si tolgono dal calcolo e il widget lo dice. Si sceglie fra i gruppi dell'anteprima."
                >
                  <MultiSceltaSelect
                    value={bozza.escludi}
                    onChange={(v: string[]) => cambia({ escludi: v })}
                    options={opzioniEscludi}
                    placeholder="nessuno"
                    optionFilterProp="label"
                    aria-label="Escludi i gruppi"
                  />
                </Form.Item>
              ) : null}
              {bozza.forma === 'kpi' && bozza.gruppo ? (
                <Form.Item label="Numero finale">
                  <Select
                    value={bozza.outAgg}
                    onChange={(v) => cambia({ outAgg: v })}
                    options={[
                      { value: 'count', label: 'nessuno: solo i gruppi' },
                      { value: 'sum', label: 'somma dei gruppi' },
                      { value: 'avg', label: 'media dei gruppi' },
                    ]}
                    aria-label="Numero finale"
                  />
                </Form.Item>
              ) : null}
              {bozza.forma === 'bar' ? (
                <Form.Item label="Quante barre">
                  <Space>
                    <InputNumber
                      controls={false}
                      min={1}
                      max={12}
                      value={bozza.topN}
                      onChange={(v) => cambia({ topN: Math.min(12, Math.max(1, Number(v) || 10)) })}
                      aria-label="Quante barre"
                    />
                    <Select
                      value={bozza.resto}
                      onChange={(v) => cambia({ resto: v })}
                      options={[
                        { value: 'altri', label: 'le altre sommate in «Altri»' },
                        { value: 'escludi', label: 'le altre escluse' },
                      ]}
                      style={{ width: 220 }}
                      aria-label="Le altre barre"
                    />
                  </Space>
                </Form.Item>
              ) : null}
              {bozza.forma === 'kpi' && !contaSoloIGruppi(trasformazione) ? (
                <>
                  <Form.Item label="Se il numero sale è">
                    <Radio.Group
                      value={bozza.sale}
                      onChange={(e) => cambia({ sale: e.target.value })}
                      aria-label="Se il numero sale"
                    >
                      {TONI.map((t) => (
                        <Radio key={t.value} value={t.value}>{t.label}</Radio>
                      ))}
                    </Radio.Group>
                  </Form.Item>
                  <Form.Item label="Se il numero scende è">
                    <Radio.Group
                      value={bozza.scende}
                      onChange={(e) => cambia({ scende: e.target.value })}
                      aria-label="Se il numero scende"
                    >
                      {TONI.map((t) => (
                        <Radio key={t.value} value={t.value}>{t.label}</Radio>
                      ))}
                    </Radio.Group>
                  </Form.Item>
                </>
              ) : null}
            </>
          )}

          {/* Per ogni forma: tornando alla lista il campo c'e' ancora. Il nome della vista
              e' tecnico: lo vede e lo cambia solo un amministratore (SXADV-6127). Per gli
              altri la scelta salvata resta nella bozza e si rimanda uguale. */}
          {widget?.sceltaDettaglio === true ? (
            <Form.Item
              label="Apri il dettaglio con"
              extra="Il clic su una riga apre questa vista. Se resta vuoto, si apre il dettaglio abituale della lista."
            >
              <Input
                value={bozza.vistaDettaglio}
                onChange={(e) => cambia({ vistaDettaglio: e.target.value })}
                placeholder={widget?.dettaglioPredefinito || 'nessun dettaglio'}
                allowClear
                aria-label="Vista di dettaglio"
              />
            </Form.Item>
          ) : null}

          {/* SXADV-6000: da quali aziende vengono i risultati. Il server rifiuta una
              scelta vuota o un'azienda non abilitata, e il messaggio resta qui. */}
          {/* SXADV-6225.3: niente piu' nota sulle righe aperte dalla Home. */}
          <Form.Item
            label="Aziende"
            extra={
              widget?.ambito?.possibile === false
                ? 'Questa lista non dipende dall\'azienda.'
                : undefined
            }
          >
            <Radio.Group
              value={bozza.ambito}
              onChange={(e) => cambia({ ambito: e.target.value })}
              disabled={widget?.ambito?.possibile === false}
              aria-label="Ambito aziende"
            >
              <Radio value="corrente">Solo l&apos;azienda corrente</Radio>
              <Radio value="scelte">Aziende scelte</Radio>
              <Radio value="tutte">Tutte le mie aziende ({(aziende || []).length})</Radio>
            </Radio.Group>
            {bozza.ambito === 'scelte' && widget?.ambito?.possibile !== false ? (
              <MultiSceltaSelect
                value={bozza.aziendeScelte}
                onChange={(v: string[]) => cambia({ aziendeScelte: v })}
                options={(aziende || []).map((a) => ({
                  value: a.codice,
                  label: a.descrizione ? `${a.codice} — ${a.descrizione}` : a.codice,
                }))}
                optionFilterProp="label"
                placeholder="Scegli le aziende"
                style={{ width: '100%', marginTop: 8 }}
                aria-label="Aziende scelte"
              />
            ) : null}
          </Form.Item>

          {puoCondividere ? (
            // Chi lo vede nel catalogo, e se arriva da solo nelle Home (CONDIVISIONE U3).
            <Form.Item
              label="Condivisione"
              extra="Chi lo riceve vede la stessa definizione, con i numeri calcolati coi suoi permessi."
            >
              <Select
                value={bozza.condivisione}
                onChange={(v: string) => cambia({ condivisione: v })}
                options={[
                  { value: 'privato', label: 'Privato' },
                  { value: 'azienda', label: 'Tutta l\'azienda' },
                  ...(sedi || []).map((s) => ({
                    value: `sede:${s.codice}`,
                    label: `Sede ${s.codice}${s.descrizione ? ` — ${s.descrizione}` : ''}`,
                  })),
                  // una sede salvata che non c'e' piu' fra quelle dell'azienda: si dice, non
                  // si mostra il valore grezzo
                  ...(bozza.condivisione.startsWith('sede:')
                    && !(sedi || []).some((x) => `sede:${x.codice}` === bozza.condivisione)
                    ? [{ value: bozza.condivisione,
                      label: `Sede ${bozza.condivisione.slice(5)} (non piu' fra le sedi)` }]
                    : []),
                ]}
                aria-label="Condivisione"
              />
              {bozza.condivisione !== 'privato' ? (
                <Checkbox
                  checked={bozza.mandato}
                  onChange={(e) => cambia({ mandato: e.target.checked })}
                  style={{ marginTop: 8 }}
                >
                  Distribuisci nelle Home
                </Checkbox>
              ) : null}
            </Form.Item>
          ) : null}

          {(widget?.criteriData || []).length > 0 ? (
            <Form.Item
              label="Le date della ricerca"
              extra="La lista con le date nuove arriva con l'aggiornamento che parte dopo il Salva."
            >
              <DateDellaRicerca
                criteri={widget?.criteriData || []}
                scelte={bozza.date}
                onChange={(chiave, scelta) => cambia({ date: { ...bozza.date, [chiave]: scelta } })}
              />
            </Form.Item>
          ) : null}

          <Form.Item label="Aggiorna ogni">
            <Select
              value={bozza.intervallo}
              onChange={(v) => cambia({ intervallo: v })}
              options={
                INTERVALLI.some((i) => i.value === bozza.intervallo)
                  ? INTERVALLI
                  : [...INTERVALLI, { value: bozza.intervallo, label: `${bozza.intervallo} minuti` }]
              }
              aria-label="Aggiorna ogni"
            />
          </Form.Item>

          {bozza.forma !== 'list' ? (
            <section className="dash-modifica-anteprima" aria-label="Anteprima" aria-busy={calcolando}>
              <Typography.Text strong>Anteprima</Typography.Text>{' '}
              {calcolando ? <Spin size="small" /> : null}
              {anteprimaDopo ? (
                <Typography.Paragraph type="secondary">
                  Il calcolo usa una colonna dal dettaglio appena scelta: il risultato si vede
                  dopo il salvataggio, col prossimo aggiornamento.
                </Typography.Paragraph>
              ) : erroreAnteprima ? (
                <Alert type="warning" showIcon title={erroreAnteprima} />
              ) : anteprima ? (
                <RisultatoVista
                  risultato={anteprima}
                  forma={bozza.forma}
                  trasformazione={trasformazione}
                  opzioni={{ sale: bozza.sale, scende: bozza.scende }}
                  colonne={colonne.map((c) => ({ item: String(c.value), etichetta: String(c.label) }))}
                />
              ) : null}
            </section>
          ) : null}

          {erroreSalva ? (
            <Alert type="error" showIcon title={erroreSalva} style={{ marginTop: 12 }} />
          ) : null}
        </Form>
      ) : null}
    </Drawer>
  );
};

export default ModificaWidget;
