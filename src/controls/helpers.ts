import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { CSSProperties, Dispatch, FocusEvent, KeyboardEvent, RefObject, SetStateAction } from 'react';
import type { RefSelectProps as BaseSelectRef } from 'antd/es/select';
import dayjs, { type Dayjs } from 'dayjs';
import type { UIControl } from '../types/ui';
import type { FieldCaption, FieldChange } from './types';
import { captureFocusBeforeReload } from '../services/focusRestore';
import { DataVersionContext } from './dataVersion';
import { formFontSizePx } from '../hooks/density';

/** Field changes flow through `handleFieldChange` in Shell, which writes to a
 *  ref WITHOUT setState. A plain controlled `<Input value={control.value}>`
 *  therefore reverts the user's keystrokes whenever `control.value` holds a
 *  fixed non-empty string (e.g. a saved record): React keeps re-applying the
 *  unchanged value prop. (It "works" during insert only because the value is
 *  then undefined, making the input effectively uncontrolled.) We hold the
 *  typed text in local state and re-sync only when the upstream
 *  `control.value` actually changes via a server round-trip — the same
 *  approach DateControl's `useLocalDayjs` uses.
 *
 *  A changed value is not the only reason to re-sync: a server payload that
 *  puts the SAME value back on a field the user has edited is still a refresh
 *  and must win over the local text (a brand-new record after "Salva+" is all
 *  nulls, exactly like the template the user typed into — SXADV-5014.1). So we
 *  also re-sync whenever the enclosing `DataVersionContext` changes, i.e. when
 *  the form was re-rendered from a server payload rather than by React. */
export function useSyncedState<T>(controlValue: T): [T, (v: T) => void] {
  return useSyncedDerived(controlValue, identity);
}

const identity = <T,>(v: T): T => v;

/** {@link useSyncedState} for controls whose local state is not the server
 *  value itself but something derived from it — a `Dayjs` parsed out of the
 *  formatted date string, say. Same re-sync rule (upstream value changed, or
 *  the form was re-rendered from a server payload), with `derive` applied on
 *  every re-sync (it is not a dependency: it must be a pure mapping over
 *  inputs that are stable for the control's lifetime). */
export function useSyncedDerived<S, T>(source: S, derive: (source: S) => T): [T, (v: T) => void] {
  const dataVersion = useContext(DataVersionContext);
  const [local, setLocal] = useState<T>(() => derive(source));
  const lastSeenRef = useRef<{ source: S; version: number }>({ source, version: dataVersion });
  useEffect(() => {
    if (source !== lastSeenRef.current.source || dataVersion !== lastSeenRef.current.version) {
      lastSeenRef.current = { source, version: dataVersion };
      setLocal(derive(source));
    }
    // `derive` is a pure per-control mapping over stable inputs (the date
    // format); as a dependency it would only re-run the effect for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, dataVersion]);
  return [local, setLocal];
}

/** String-coerced variant for text inputs (cleared value is `''`, never
 *  `null` — which antd would treat as uncontrolled). */
export function useSyncedValue(controlValue: unknown): [string, (v: string) => void] {
  return useSyncedState(controlValue == null ? '' : String(controlValue));
}

export function javaToDayjsFormat(fmt: string | undefined): string | undefined {
  if (!fmt) return undefined;
  return fmt.replace(/dd/g, 'DD').replace(/yyyy/g, 'YYYY').replace(/yy/g, 'YY');
}

/** Autocomplete a partially-typed Italian date, restoring the flexible input
 *  the classic (ExtJS) line accepted but the antd DatePicker's strict
 *  single-format parse dropped (SXADV-5469). Missing month/year are filled
 *  from *today*; a 2-digit year uses dayjs's own century pivot.
 *
 *  Accepted forms (separators: `/ - .` or space), `dateFmt` = display format
 *  (`DD/MM/YYYY`):
 *    - `1`/`2` digits or one token        → day only, current month + year
 *    - `4` digits or `dd/mm`              → dd/mm, current year
 *    - `6` digits or `dd/mm/yy`           → 2-digit year (dayjs pivot)
 *    - `8` digits or `dd/mm/yyyy`         → full date
 *    - `3`/`5`/`7` bare digits            → rejected (matches legacy)
 *  Returns a validated `Dayjs`, or `null` when the input can't be completed
 *  into a real calendar date. */
export function parseFlexibleDate(raw: string, dateFmt = 'DD/MM/YYYY'): Dayjs | null {
  const s = (raw ?? '').trim();
  if (!s) return null;

  // Already a well-formed value in the display format — keep it as-is.
  const strict = dayjs(s, dateFmt, true);
  if (strict.isValid()) return strict;

  const now = dayjs();
  let day: string;
  let month: string;
  let year: string | undefined;

  if (/[^0-9]/.test(s)) {
    const parts = s.split(/[^0-9]+/).filter((p) => p.length > 0);
    if (parts.length === 0) return null;
    [day, month, year] = [parts[0], parts[1] ?? String(now.month() + 1), parts[2]];
  } else {
    switch (s.length) {
      case 1:
      case 2:
        [day, month, year] = [s, String(now.month() + 1), undefined];
        break;
      case 4:
        [day, month, year] = [s.slice(0, 2), s.slice(2, 4), undefined];
        break;
      case 6:
        [day, month, year] = [s.slice(0, 2), s.slice(2, 4), s.slice(4, 6)];
        break;
      case 8:
        [day, month, year] = [s.slice(0, 2), s.slice(2, 4), s.slice(4, 8)];
        break;
      default:
        return null; // 3, 5, 7, or > 8 bare digits
    }
  }

  if (!year) year = String(now.year());

  const dd = day.padStart(2, '0');
  const mm = month.padStart(2, '0');
  // Parse against the matching year width so dayjs applies its 2-digit pivot.
  const yearFmt = year.length <= 2 ? 'YY' : 'YYYY';
  const yyyy = year.padStart(yearFmt === 'YY' ? 2 : 4, '0');
  const parsed = dayjs(`${dd}/${mm}/${yyyy}`, `DD/MM/${yearFmt}`, true);
  return parsed.isValid() ? parsed : null;
}

/** Completa un'ora battuta a mano, come faceva `checkTime` del legacy
 *  (JSLib.js): il TimePicker antd accetta solo `HH:mm` esatto e un '1030'
 *  seguito dal Tab lasciava il campo vuoto.
 *
 *    - `1`/`2` cifre            → ora intera ('9' → 09:00)
 *    - `3` cifre                → H mm ('930' → 09:30)
 *    - `4` cifre                → HH mm ('1030' → 10:30)
 *    - ora e minuti separati da un carattere qualsiasi non numerico, 1-2
 *      cifre ciascuno ('9:5' → 09:05, '9.30', '10,30'); l'ora seguita solo
 *      da `:`, `.` o `,` vale l'ora intera ('9:' → 09:00)
 *  Ore > 23 e minuti > 59 sono `null`, come nel legacy. Dove il legacy
 *  indovinava si rifiuta: 5+ cifre (lui troncava a 4), tre gruppi ('1:2:3'),
 *  minuti senza ora (':30' prendeva l'ora corrente). Del `Dayjs` restituito
 *  contano solo ora e minuti. */
export function parseFlexibleTime(raw: string): Dayjs | null {
  const s = (raw ?? '').trim();
  let hh: string;
  let mm: string;
  const sep = s.match(/^(\d{1,2})[^\d]+(\d{1,2})$/) ?? s.match(/^(\d{1,2})[:.,]$/);
  if (sep) [hh, mm] = [sep[1], sep[2] ?? '0'];
  else if (/^\d{1,2}$/.test(s)) [hh, mm] = [s, '0'];
  else if (/^\d{3,4}$/.test(s)) [hh, mm] = [s.slice(0, -2), s.slice(-2)];
  else return null;
  const [h, min] = [Number(hh), Number(mm)];
  if (h > 23 || min > 59) return null;
  return dayjs().startOf('day').hour(h).minute(min);
}

/** Un testo gia' nel formato esatto, battuto nel campo: `undefined` se non e'
 *  nel formato (tocca al chiamante interpretarlo), `null` se e' nel formato ma
 *  e' lo stesso valore che il campo ha gia', altrimenti la data da committare.
 *
 *  Il testo valido rc-picker lo tiene nel suo stato interno e lo conferma solo
 *  con Invio, col Tab, o quando il pannello si chiude. Finche' il pannello si
 *  apriva a ogni tasto, il blur lo chiudeva e il valore passava; col pannello
 *  che resta chiuso mentre si digita (SXADV-5740.0), uscire col MOUSE lasciava
 *  la data scritta per intero solo a video: Salva mandava quella vecchia. Il
 *  confronto col valore attuale evita il doppio commit dopo un Tab, che l'ha
 *  gia' confermata (il keydown e' un evento discreto: React ridisegna prima
 *  del blur, e `current` e' gia' la data nuova). */
export function typedExactValue(raw: string, fmt: string, current: Dayjs | null | undefined): Dayjs | null | undefined {
  const d = dayjs(raw, fmt, true);
  if (!d.isValid()) return undefined;
  return current && current.format(fmt) === raw ? null : d;
}

/** Blur handler for antd `DatePicker` that restores flexible date entry. Used
 *  with `preserveInvalidOnBlur` so the picker keeps (rather than wipes) the raw
 *  typed text on focus-out: this handler then reads it and, when the picker's
 *  own strict parse would have rejected it, autocompletes via
 *  {@link parseFlexibleDate} and commits the result. Single display format is
 *  kept (not a format array) so the picker never commits mid-typing. Supports
 *  timestamp formats by splitting off a trailing time token, and time-only
 *  formats (no day/year token) via {@link parseFlexibleTime}.
 *
 *  Un testo gia' nel formato esatto lo committa anche lui, se e' diverso dal
 *  valore attuale ({@link typedExactValue}): uscendo col mouse rc-picker non lo
 *  conferma piu' (SXADV-5740).
 *
 *  Restituisce anche una `key` da dare al picker. Un testo che si completa
 *  nello STESSO valore del campo ('900' su 09:00, '5/7/2026' su 05/07/2026)
 *  non si committa (sarebbe un reload per niente), ma rc-picker riscrive il
 *  proprio testo solo quando cambia il valore formattato: con
 *  `preserveInvalidOnBlur` a video restava '900'. Cambiare la chiave rimonta
 *  il picker, a fuoco gia' uscito, e il testo torna quello del valore. Lo
 *  stesso per un testo che non si lascia interpretare ('2500', '31/02'): non
 *  si committa e a video torna il valore, invece di un testo che Salva non
 *  manderebbe.
 *
 *  `onResync` chiude il pannello di chi controlla `open` ({@link usePickerOpen}):
 *  uscendo col mouse rc-picker chiude in un requestAnimationFrame, che il
 *  rimontaggio annulla, e il picker nuovo nasceva col pannello aperto. */
export function useFlexibleDateBlur(
  fmt: string,
  commit: (value: Dayjs | null, valueStr: string) => void,
  currentValue?: Dayjs | null,
  onResync?: () => void,
): [onBlur: (e: FocusEvent<HTMLElement>) => void, key: number] {
  const [resyncKey, setResyncKey] = useState(0);
  const onBlur = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      // rc-picker passa lo stesso `onBlur` anche al PANNELLO del calendario:
      // dopo una scelta il fuoco lascia il `<div>` del pannello, che non ha un
      // `value`. Letto come "campo svuotato", con `currentValue` ancora sulla
      // data vecchia (la closure precede il commit della scelta) committava
      // null subito dopo la data appena scelta: il campo lampeggiava e si
      // svuotava. Su un campo vuoto `currentValue` era null e la guardia sotto
      // lo salvava, per questo passando dalla X funzionava (SXADV-5740.1).
      // Il testo da interpretare sta solo nell'input.
      if (!(e.target instanceof HTMLInputElement)) return;
      const raw = e.target.value?.trim();
      // Il fuoco passa al pannello del calendario (mousedown su un giorno, un'ora,
      // OK). Un testo nel formato esatto (anche quello che l'input mostra dopo un
      // clic su una cella, in attesa di OK) rc-picker lo conosce gia' e lo
      // conferma lui: confermarlo qui gli faceva trovare un valore uguale, niente
      // `onChange`, niente `restorePickerFocus`, fuoco su <body> (SXADV-6304.1).
      // Un testo libero ('1115') invece rc-picker non lo capisce: lo si interpreta
      // qui come prima. In entrambi i casi, e anche quando si risceglie il valore
      // che il campo ha gia' (rc-picker non chiama `onChange`), il fuoco va
      // rimesso nel campo a mano quando il pannello lo lascia cadere su <body>.
      const dropdown = e.relatedTarget instanceof Element ? e.relatedTarget.closest('.ant-picker-dropdown') : null;
      if (dropdown) {
        const input = e.target;
        const onPanelFocusOut = (ev: Event) => {
          const to = (ev as globalThis.FocusEvent).relatedTarget;
          if (to instanceof Node && dropdown.contains(to)) return; // si muove dentro il pannello
          dropdown.removeEventListener('focusout', onPanelFocusOut);
          if (to && to !== document.body) return; // il fuoco va altrove di proposito
          requestAnimationFrame(() => {
            const a = document.activeElement;
            if (input.isConnected && (!a || a === document.body)) input.focus();
          });
        };
        dropdown.addEventListener('focusout', onPanelFocusOut);
      }
      if (dropdown && raw && typedExactValue(raw, fmt, currentValue) !== undefined) return;
      if (!raw) {
        // Emptied via keyboard (Canc/Backspace). With `preserveInvalidOnBlur`
        // the picker keeps the controlled `value` prop and visually restores
        // the old date on blur, so the clear never sticks (SXADV-5489.1).
        // Commit null to make the keyboard clear persist — but only when there
        // was a value, else every tab-through of an empty date field would
        // fire a spurious change/reload.
        if (currentValue) commit(null, '');
        return;
      }
      const exact = typedExactValue(raw, fmt, currentValue);
      if (exact !== undefined) {
        if (exact) commit(exact, raw);
        return;
      }

      const resync = () => {
        setResyncKey((k) => k + 1);
        onResync?.();
      };
      const commitIfChanged = (d: Dayjs | null) => {
        if (!d || (currentValue && currentValue.format(fmt) === d.format(fmt))) resync();
        else commit(d, d.format(fmt));
      };
      const hasTime = /[Hh]/.test(fmt);
      if (!/[DY]/.test(fmt)) {
        // Campo solo ora (TimeControl).
        commitIfChanged(parseFlexibleTime(raw));
        return;
      }
      const dateFmt = hasTime ? fmt.split(/\s+/)[0] : fmt;
      let datePart = raw;
      let timePart = '';
      if (hasTime) {
        const m = raw.match(/^(\S+)\s+(.+)$/);
        if (m) [, datePart, timePart] = m;
      }

      let d = parseFlexibleDate(datePart, dateFmt);
      if (d && hasTime) {
        // Senza ora la mezzanotte; un'ora scritta ma non valida non diventa
        // 00:00 in silenzio.
        const t = timePart ? parseFlexibleTime(timePart) : dayjs().startOf('day');
        d = t && d.hour(t.hour()).minute(t.minute());
      }
      commitIfChanged(d);
    },
    [fmt, commit, currentValue, onResync],
  );
  return [onBlur, resyncKey];
}

/** Return focus to a date/time picker's input after a value is chosen from its
 *  popup. antd closes the panel on a calendar/clock selection but — unlike a
 *  click on the field itself — does NOT return focus to the input (rc-picker's
 *  `triggerConfirm` force-closes the panel without the refocus `onSelectorClick`
 *  does). Focus falls to `<body>`, so the next Tab lands on the page's first
 *  focusable element — the app-bar "Esci" button — instead of the next field
 *  (SXADV-5680). `.focus()` only focuses the input; it does not reopen the panel
 *  (rc-picker opens only on click/keydown), so this is safe.
 *
 *  Guard (see inline note): restore only when focus is "stranded" — on `<body>`
 *  or still on the picker's own dropdown. A real Tab-out has moved focus to a
 *  genuine next field, so it is left alone. NOTE this covers only the case where
 *  the picker stays mounted; a field that fires a server reload on change
 *  remounts the picker (ref becomes null) and is instead handled by
 *  `captureFocusBeforeReload`'s id fallback + `restoreFocus`. */
export function useRestorePickerFocus(
  pickerRef: RefObject<{ focus: () => void } | null>,
): () => void {
  return useCallback(() => {
    requestAnimationFrame(() => {
      const active = document.activeElement as HTMLElement | null;
      // "Stranded" focus after a popup selection: either dropped to <body>, or
      // still held by the picker's own dropdown panel (antd keeps the panel
      // mounted+focused through its close transition, so it isn't <body> yet).
      // A real Tab-out has instead moved focus to a genuine next field — not the
      // dropdown, not <body> — so we leave that alone.
      const stranded =
        !active ||
        active === document.body ||
        active.closest('.ant-picker-dropdown') != null;
      if (stranded) pickerRef.current?.focus();
    });
  }, [pickerRef]);
}

/** Apertura del calendario di un DatePicker/TimePicker antd: si apre dal clic
 *  sul campo (icona compresa) o dalla tastiera (Freccia giu', anche con Alt o
 *  Ctrl, e Ctrl+Spazio come le combo), MAI dalla digitazione.
 *
 *  rc-picker apre il pannello a ogni carattere battuto (`onHelp`) e su Invio:
 *  chi scriveva una data in un campo vuoto se lo trovava aperto sopra la form
 *  e per uscire gli servivano due Tab, uno per il pannello e uno per il campo
 *  (SXADV-5740.0). Nel legacy si digita e basta. Come `useSelectOpen`, gli
 *  `onOpenChange` di antd valgono solo per CHIUDERE; ad aprire siamo noi. E
 *  se l'utente comincia a scrivere col pannello gia' aperto (aperto dal clic
 *  con cui e' entrato nel campo) il pannello si chiude: sta digitando.
 *
 *  I campi DATA passano anche `allowClear={false}`: sui campi valorizzati la X di
 *  antd compare al passaggio del mouse ESATTAMENTE sopra l'icona del
 *  calendario, e chi cliccava "l'icona" svuotava il campo (con reload partiva
 *  subito un Post vuoto). Il legacy non aveva la X: si svuota con
 *  Canc/Backspace, che committa il vuoto (SXADV-5489.1). Vale anche per i
 *  campi ora, che hanno lo stesso blur flessibile; la X la tiene solo l'editor
 *  di cella della griglia, dove Canc non committa il vuoto.
 *
 *  `disabled`: il clic su un campo disabilitato non deve lasciare il calendario
 *  "armato". rc-picker chiama `onClick` anche li', e siccome da disabilitato
 *  non chiede mai di chiudere, il pannello si aprirebbe da solo appena un
 *  reload rende il campo modificabile. */
export function usePickerOpen(disabled?: boolean): {
  open: boolean;
  onOpenChange: (visible: boolean) => void;
  onClick: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
} {
  const [open, setOpen] = useState(false);
  const onOpenChange = useCallback((visible: boolean) => {
    if (!visible) setOpen(false);
  }, []);
  // Reso disabilitato col pannello aperto (una risposta arrivata in quel
  // momento): rc-picker non chiede di chiudere, e il pannello si riaprirebbe
  // da solo quando il campo torna modificabile.
  if (disabled && open) setOpen(false);
  const onClick = useCallback(() => {
    if (!disabled) setOpen(true);
  }, [disabled]);
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === ' ')) {
      e.preventDefault();
      setOpen(true);
    } else if (e.key.length === 1 || ['Backspace', 'Delete', 'Process', 'Unidentified'].includes(e.key)) {
      // 'Process'/'Unidentified': composizione IME e tastiere virtuali.
      if (!e.ctrlKey && !e.metaKey) setOpen(false);
    }
  }, []);
  return { open, onOpenChange, onClick, onKeyDown };
}

/** Controlled-`open` state for an antd `Select` that opens ONLY on a deliberate
 *  gesture — typing, or a click on the trigger arrow — never on a plain
 *  body/focus click. antd opens the dropdown on any click of the selector, but
 *  the legacy (ExtJS) combo dropped its list only from the trigger button or
 *  typeahead; a body click just focused the field (SXADV-5489.2). The returned
 *  `onOpenChange` honors antd's CLOSE requests (click-away, blur, selection) but
 *  ignores its OPEN requests — callers open explicitly via `setOpen`. */
export function useSelectOpen(): {
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  onOpenChange: (visible: boolean) => void;
} {
  const [open, setOpen] = useState(false);
  const onOpenChange = useCallback((visible: boolean) => {
    if (!visible) setOpen(false);
  }, []);
  return { open, setOpen, onOpenChange };
}

/** Il clic che PORTA il fuoco in un campo numerico ne seleziona tutto il
 *  contenuto, come il TAB e come `selectOnFocus` dei campi ExtJS della linea
 *  legacy: un importo gia' scritto si riscrive subito, invece di dover prima
 *  cancellare le cifre (SXADV-5932). Un secondo clic, a fuoco gia' dentro, non
 *  viene toccato: il browser mette il cursore dove si e' cliccato, cosi' si
 *  corregge una cifra sola.
 *
 *  Va sul mousedown e non sul focus: il cursore il browser lo mette come
 *  azione predefinita del mousedown, DOPO l'evento focus, quindi un `select()`
 *  fatto nel focus viene subito disfatto. Qui si ferma quell'azione e si fanno
 *  a mano le due cose che contano: fuoco e selezione.
 *
 *  Si aggancia come `onMouseDownCapture` all'involucro del campo; conta solo il
 *  clic dentro il riquadro dell'`<input>` (il "€" accanto non porta il fuoco
 *  nemmeno nel legacy). */
export function selectAllOnMouseFocus(e: {
  button: number;
  target: EventTarget | null;
  currentTarget: { querySelector(sel: string): HTMLInputElement | null };
  preventDefault(): void;
}): void {
  if (e.button !== 0) return;
  const input = e.currentTarget.querySelector('input');
  if (!input || input.disabled || input.readOnly) return;
  if (input.ownerDocument?.activeElement === input) return;
  const box = input.parentElement;
  if (!box || !box.contains(e.target as Node | null)) return;
  e.preventDefault();
  input.focus();
  input.select();
}

/** Fa di una `Select` antd un campo di TESTO vero quando ha un valore.
 *
 *  antd v6 non mette il valore scelto nell'`<input>`: lo scrive come nodo di
 *  testo dentro `.ant-select-content` e ci appoggia sopra un `<input>` vuoto in
 *  posizione assoluta, largo quanto la cella. Il testo che si vede e' quindi
 *  sotto l'input e il mouse non lo raggiunge mai: niente doppio clic per
 *  selezionare una parola, niente selezione parziale (solo il codice, solo il
 *  codice fiscale), niente CTRL+C — mentre nel legacy la combo ExtJS era un
 *  `<input>` con dentro la descrizione, e tutto questo funzionava
 *  (SXADV-5641.1).
 *
 *  Rimedio: mentre il campo ha il fuoco e la tendina e' chiusa, teniamo la
 *  didascalia dentro l'input via `searchValue`. antd fa il resto — con un testo
 *  di ricerca marca il contenuto `-has-search-value`, che rende trasparente il
 *  nodo di testo sottostante — quindi non si vede doppio, e quello che si legge
 *  e' testo di un input: selezionabile, copiabile, modificabile. Al primo fuoco
 *  lo selezioniamo tutto (come `selectOnFocus` di ExtJS), cosi' battere un
 *  carattere lo sostituisce invece di appenderlo in coda.
 *
 *  Aprendo la tendina il testo se ne va: la lista va mostrata INTERA, non
 *  filtrata sulla descrizione di quello che e' gia' scelto. */
export function useComboTextField(label: string, open: boolean): {
  selectRef: RefObject<BaseSelectRef | null>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  showLabel: (next: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  focusInput: () => void;
} {
  const selectRef = useRef<BaseSelectRef | null>(null);
  const [search, setSearch] = useState('');
  const focusedRef = useRef(false);
  const [focused, setFocused] = useState(false);
  // Fuoco dentro, tendina chiusa, input vuoto: la didascalia torna nell'input.
  // Chiudendo la tendina rc-select chiama da se' `onSearch('')` (un suo effetto
  // su `rawOpen`), e dopo una SCELTA questo cancellava la didascalia appena
  // rimessa da `showLabel`: il nominativo restava sotto un input vuoto e col
  // mouse non se ne selezionava nessuna parte (SXADV-5641B). Niente selezione
  // qui: chi e' gia' nel campo deve poterne evidenziare un pezzo.
  if (focused && !open && !search && label) setSearch(label);
  // Stessa cosa quando cambia il VALORE con il fuoco dentro (il server ne
  // rimanda un altro dopo il reload, o un Esc lo riporta indietro): se l'input
  // mostra ancora la didascalia di prima, si allinea a quella nuova — non deve
  // leggersi un nominativo e valerne un altro.
  const [seenLabel, setSeenLabel] = useState(label);
  if (label !== seenLabel) {
    setSeenLabel(label);
    if (focused && !open && search === seenLabel) setSearch(label);
  }
  const inputEl = useCallback(
    () => selectRef.current?.nativeElement?.querySelector<HTMLInputElement>('input') ?? null,
    [],
  );
  const onFocus = useCallback(() => {
    focusedRef.current = true;
    setFocused(true);
    if (open) {
      // Si torna da un'altra finestra a tendina aperta: il testo cercato e'
      // rimasto (vedi onBlur) e, come nel legacy, torna evidenziato
      // (SXADV-5641D).
      requestAnimationFrame(() => {
        const input = inputEl();
        if (input?.value) input.select();
      });
      return;
    }
    if (!label) return;
    setSearch(label);
    // L'input prende il testo al giro di render successivo: la selezione va
    // chiesta dopo, o si seleziona il vuoto.
    requestAnimationFrame(() => inputEl()?.select());
  }, [open, label, inputEl]);
  const onBlur = useCallback(() => {
    // La finestra ha perso il fuoco (CTRL+TAB, ALT+TAB): il browser manda il
    // blur all'input ma il fuoco della pagina resta li', e antd tiene aperta
    // la tendina. Svuotare qui faceva sparire la stringa digitata sotto una
    // lista ancora filtrata su di essa (SXADV-5641D). Al ritorno arriva un
    // focus normale; se invece si rientra cliccando un altro campo l'input non
    // riceve un secondo blur, e la pulizia si fa al rientro nella finestra.
    if (typeof document !== 'undefined' && !document.hasFocus()) {
      const input = inputEl();
      const win = input?.ownerDocument?.defaultView
        ?? (typeof window !== 'undefined' ? window : undefined);
      win?.addEventListener('focus', () => {
        if (document.activeElement === input) return;
        focusedRef.current = false;
        setFocused(false);
        setSearch('');
      }, { once: true });
      return;
    }
    focusedRef.current = false;
    setFocused(false);
    setSearch('');
  }, [inputEl]);
  /** Scelta una voce, la sua didascalia torna nell'input (il campo ha ancora il
   *  fuoco, e quello che si vede dev'essere di nuovo testo selezionabile).
   *  Va chiamato: con `searchValue` controllato antd non puo' piu' ripulire da
   *  se' il testo di ricerca dopo una scelta, e "rossi" resterebbe scritto
   *  sopra il nominativo appena scelto. */
  const showLabel = useCallback((next: string) => {
    setSearch(focusedRef.current ? next : '');
  }, []);
  const focusInput = useCallback(() => selectRef.current?.focus(), []);
  return { selectRef, search, setSearch, showLabel, onFocus, onBlur, focusInput };
}

const norm = (v: unknown): string | undefined =>
  v == null || v === '' ? undefined : String(v);

/** onKeyDown for a single-select antd `Select` (`showSearch`) handling two keys
 *  the legacy line supported but antd doesn't for single-selects (SXADV-5489.2):
 *
 *  - **Canc/Backspace** with an empty search box clears the value from the
 *    keyboard (antd only removes selections on Backspace in `mode="multiple"`).
 *    Lo stesso, e anche lo **Spazio**, quando l'input contiene la didascalia
 *    tutta selezionata a tendina chiusa (SXADV-5641C).
 *  - **Esc** acts as a field-level undo, restoring `baseline` (the last
 *    server/committed value) — a value the user had just cleared or changed is
 *    otherwise lost. Also closes the dropdown, since `open` is controlled.
 *  - **Freccia giu'** (e Ctrl+Space / Ctrl+ArrowDown) apre la lista da
 *    tastiera. La tendina e' controllata e resta chiusa sul focus, quindi
 *    questo e' l'equivalente da tastiera del clic sulla freccia — ed e' il
 *    gesto che la linea legacy aveva e che qui mancava (SXADV-5641.2). A lista
 *    gia' aperta la freccia giu' NON viene intercettata: li' e' antd a
 *    spostare l'evidenziazione fra le voci.
 *
 *  `clear`/`restore` receive the value to commit; `close`/`openList` toggle;
 *  `isOpen` dice se la tendina e' gia' aperta. */
export function useSelectKeys(
  value: unknown,
  baseline: unknown,
  clear: (val: unknown) => void,
  restore: (val: string | undefined) => void,
  close: () => void,
  openList: () => void,
  isOpen = false,
): (e: KeyboardEvent<HTMLElement>) => void {
  return useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.ctrlKey && (e.code === 'Space' || e.key === ' ' || e.key === 'ArrowDown')) {
        e.preventDefault();
        e.stopPropagation();
        openList();
        return;
      }
      // Freccia giu' a tendina chiusa: apre, come nel legacy. Aperta, lascia
      // fare ad antd (scorrimento fra le voci). Alt+Down e' lo stesso gesto
      // sui <select> nativi, quindi passa di qui anche lui.
      if (e.key === 'ArrowDown' && !isOpen && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        openList();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        const b = norm(baseline);
        if (b !== norm(value)) restore(b); // undo to the baseline
        return;
      }
      const space = e.key === ' ' && !e.ctrlKey && !e.altKey && !e.metaKey;
      // Ctrl+X sulla didascalia tutta selezionata: taglia (la copia la fa il
      // browser, niente preventDefault) e svuota il campo, come cancellarla.
      const cut = (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'x' || e.key === 'X');
      if (cut && value != null && value !== '' && !isOpen) {
        const t = e.target as HTMLInputElement;
        if (t.value && t.selectionStart === 0 && t.selectionEnd === t.value.length) clear(undefined);
        return;
      }
      if (e.key !== 'Backspace' && e.key !== 'Delete' && !space) return;
      if (value == null || value === '') return;
      // A tendina chiusa l'input contiene la didascalia del valore scelto
      // (useComboTextField), che rientrando nel campo e' tutta selezionata:
      // Canc, Backspace o Spazio svuotano il campo al primo colpo, come nel
      // legacy. Prima cancellavano solo il testo e serviva un secondo Canc
      // (SXADV-5641C). Una selezione parziale invece si modifica come testo.
      const input = e.target as HTMLInputElement;
      const text = input.value ?? '';
      const allSelected = text !== '' && !isOpen
        && input.selectionStart === 0 && input.selectionEnd === text.length;
      // Non-empty search input → the key edits the filter text, don't hijack it.
      if (text && !allSelected) return;
      // Spazio a campo senza testo: lo si lascia scrivere, e la digitazione
      // apre la lista (handleSearch) — e' il gesto di 5641.2.
      if (space && !text) return;
      e.preventDefault();
      e.stopPropagation();
      clear(undefined);
    },
    [value, baseline, clear, restore, close, openList, isOpen],
  );
}

/** Testo di una stringa con entita' HTML. Il parsing avviene in un documento
 *  inerte (DOMParser): uno `<span>` di questa pagina, anche staccato, carica le
 *  immagini e ne esegue i gestori, quindi un valore con `<img onerror>` girava
 *  solo per essere decodificato. */
export function decodeHtmlEntities(s: string): string {
  if (!s || !/[<&]/.test(s)) return s;
  return new DOMParser().parseFromString(s, 'text/html').body.textContent || s;
}

export function getFieldName(control: UIControl): string {
  return control.name || control.id || '';
}

/** L'id DOM dell'elemento che riceve il fuoco di un campo: l'`id` del server
 *  se c'e', altrimenti il nome di campo ("nome.viewstate", unico nella
 *  maschera). Il CORE manda `id` solo nella resa FULL: nel percorso normale a
 *  due fasi (METADATA/DATA) il descrittore porta solo `name`, e senza un id
 *  sull'input il fuoco non si poteva ridare dopo un ricaricamento — dopo una
 *  scelta col mouse da una tendina o dal calendario restava su <body> e il TAB
 *  finiva su "Esci" (SXADV-6353, gia' SXADV-5680). `undefined`, mai `""`,
 *  quando non c'e' nessuno dei due. */
export function controlDomId(control: UIControl): string | undefined {
  return control.id || control.name || undefined;
}

/** Wire-form name for a query field's negation ("$not") flag. The server reads
 *  it as `controlName + "$not" + "." + viewstateId` (the `$not` infix sits
 *  BEFORE the viewstate-id suffix — see UIControl.getControlName(item,vs,"$not")).
 *  The hydrated field name is `controlName.viewstateId`, so we must insert
 *  `$not` before the trailing `.viewstateId`, not append it at the end
 *  (SXADV-5465). Falls back to a plain suffix when the name has no binding. */
export function negationFieldName(wireName: string): string {
  const i = wireName.lastIndexOf('.');
  return i >= 0
    ? wireName.slice(0, i) + '$not' + wireName.slice(i)
    : wireName + '$not';
}

/* Larghezza di un campo dal suo `size` (SXADV-5796) ------------------------ */

/** Il carattere con cui la layout-table disegna davvero i controlli — lo stesso
 *  di `RULER_FONT_FAMILY` in `ViewRenderer`, dove serve a misurare le etichette. */
const FIELD_FONT_FAMILY = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** Ingombro fisso di un `<input>` della layout-table: 6px di padding per lato
 *  (regola `.layout-table .ant-input`) piu' 1px di bordo per lato. Non e' spazio
 *  per il testo e va aggiunto alla larghezza dei caratteri, altrimenti gli
 *  ultimi caratteri finiscono sotto il bordo destro. */
const FIELD_CHROME = 14;

/** Larghezza di ripiego per un campo che non dichiara un `size`. NON e' un
 *  tetto: il writer HTML legacy emetteva un `<input size="N">` nudo, che il
 *  browser dimensiona su N caratteri senza alcun limite, e il tetto che stava
 *  qui faceva uscire a 500px un campo che ne aveva dichiarati 80 (~740px) in
 *  una cella che di posto ne aveva 778 (SXADV-5809). Il limite vero resta la
 *  cella, via `max-width: 100%` — lo stesso ragionamento con cui il tetto era
 *  gia' stato tolto ai combo in SXADV-5796.4. */
const NO_SIZE_FIELD_WIDTH = 500;

/** Spazio dell'etichetta con il simbolo di valuta, che da SXADV-5653.3 sta
 *  FUORI dal riquadro dell'`InputNumber` (simbolo piu' il divario di 4px con
 *  cui l'involucro lo stacca dal campo). Le frecce di incremento, che prima
 *  chiedevano la loro parte di questo ingombro, non ci sono piu' (5653.2). */
const CURRENCY_GUTTER = 20;

let fieldMetrics: { font: string; ch: number; max: number } | null = null;

/** Larghezza del carattere medio e di quello piu' largo, al corpo corrente.
 *  Misurate su canvas (nessun nodo nel DOM, nessun reflow) e memoizzate per
 *  font: il corpo cambia solo quando l'utente cambia preset di densita'. */
function getFieldMetrics(): { ch: number; max: number } {
  const px = formFontSizePx();
  const font = `${px}px ${FIELD_FONT_FAMILY}`;
  if (fieldMetrics && fieldMetrics.font === font) return fieldMetrics;
  let ch = px * 0.68;
  let max = px;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.font = font;
      // Non la cifra "0" (che in Inter e' anche il valore di `1ch`): i campi di
      // questa applicazione contengono soprattutto CODICI in maiuscolo, e una
      // maiuscola e' mediamente piu' larga di una cifra — un codice fiscale di
      // 16 caratteri misura 143px contro i 128 che 16 cifre occuperebbero.
      // Dimensionare sulla cifra tagliava le ultime lettere.
      const zero = ctx.measureText('0').width;
      const upper = ctx.measureText('ABCDEFGHIJKLMNOPQRSTUVWXYZ').width / 26;
      ch = Math.max(zero, upper) || ch;
      max = ctx.measureText('W').width || max;
    }
  } catch {
    // Canvas negato: restano le stime proporzionali al corpo, che sbagliano di
    // qualche pixel ma non di un carattere intero come faceva la costante 8.
  }
  fieldMetrics = { font, ch, max };
  return fieldMetrics;
}

/** Larghezza in px che un campo deve avere per mostrare `size` caratteri.
 *
 *  Il `size` del controllo e' un numero di CARATTERI (la lunghezza utile del
 *  dato, vedi `TextUIControl.getSize`), non dei pixel. La formula precedente
 *  — `size * 8 + 16` — inchiodava il carattere a 8px, che e' esattamente la
 *  larghezza della cifra "0" di Inter a 13px: giusta per i numeri, corta per
 *  qualsiasi testo in maiuscolo (una "M" ne misura 12) e sbagliata a ogni
 *  altro corpo, quindi anche ai preset Compatta/Ampia (SXADV-5745).
 *  Risultato: campi tagliati di pochi pixel, sempre gli stessi a qualunque
 *  zoom perche' zoom e corpo scalano insieme — un "MO" in un campo Provincia
 *  da 2 caratteri chiedeva 34px e ne riceveva 32 (SXADV-5796.1B).
 *
 *  Qui si riproduce invece la regola con cui il browser dimensiona un
 *  `<input size=N>`: N volte la larghezza di un carattere medio (misurato, non
 *  supposto), piu' un carattere largo di franco, piu' l'ingombro dell'input.
 *  Essere generosi non costa: questa e' la larghezza VOLUTA dalla view, e la
 *  cella la limita comunque. */
export function fieldWidthForSize(size?: number): number {
  if (!size || size <= 0) return NO_SIZE_FIELD_WIDTH;
  return rawFieldWidth(size);
}

function rawFieldWidth(size: number): number {
  const { ch, max } = getFieldMetrics();
  return Math.ceil(size * ch + max + FIELD_CHROME);
}

/** La larghezza dal `size` per un combo.
 *
 *  Un combo mostra una DESCRIZIONE decodificata, e quando non ci sta non la
 *  taglia: la ellissa. Il `size` della view e' scritto apposta per contenerla
 *  (`size="70"` su Cod.Particolarita' dell'Inps), e il vecchio tetto di 500px
 *  la rendeva illeggibile pur avendo spazio (SXADV-5796.4). Da SXADV-5809 il
 *  tetto non c'e' piu' nemmeno per il testo, quindi questa e' ormai identica a
 *  {@link fieldWidthForSize} per un size dichiarato: resta separata perche' il
 *  ripiego SENZA size e' diverso (il combo ha un suo `min-width`). */
export function comboWidthForSize(size: number): number {
  return rawFieldWidth(size);
}

export function getTextMaxWidth(control: UIControl): number {
  return fieldWidthForSize(control.size);
}

/** L'icona del calendario/orologio di un `DatePicker`, che sta DENTRO il
 *  riquadro insieme al testo, piu' lo stacco con cui antd la separa. Il legacy
 *  il pulsantino del calendario ce l'aveva fuori dall'`<input>`, quindi non
 *  toglieva un carattere alla data: qui va aggiunto, o la data ci sta per un
 *  pelo e l'ultima cifra finisce sotto l'icona. */
const PICKER_SUFFIX = 18;

/** Larghezza di un campo data/ora/timestamp: i caratteri del FORMATO che la
 *  view dichiara (`dd/MM/yyyy` = 10) piu' l'icona che gli sta dentro.
 *
 *  Erano tre costanti scritte a mano — 96, 95 e 170 px — cioe' la stessa
 *  scommessa sul corpo del carattere che {@link fieldWidthForSize} ha gia'
 *  smesso di fare: giuste a 13px e strette a 14 (preset "Ampia"), dove
 *  "04/09/2026" perdeva l'ultima cifra sotto il calendario (SXADV-5874.2).
 *  Misurate sul corpo corrente, invece, valgono a ogni preset e a ogni zoom. */
export function pickerWidthForFormat(format: string | undefined, fallbackChars: number): number {
  const chars = format && format.length > 0 ? format.length : fallbackChars;
  return rawFieldWidth(chars) + PICKER_SUFFIX;
}

/** Come {@link fieldWidthForSize}, per i campi numerici (`InputNumber`). Il
 *  riquadro non ospita piu' nulla oltre alle cifre — ne' le frecce (5653.2) ne'
 *  il simbolo di valuta (5653.3, ora accanto al campo: vedi
 *  {@link moneyWidthForSize}) — quindi vale la larghezza del testo. Il valore
 *  e' allineato a destra, quindi quello che si perde restringendo sono le cifre
 *  piu' significative. Senza `size` resta il default storico di 125px. */
export function numberWidthForSize(size?: number): number {
  if (!size || size <= 0) return 125;
  return fieldWidthForSize(size);
}

/** Ingombro TOTALE di un importo: il campo piu' l'etichetta della valuta che
 *  gli sta accanto. Serve al righello, che deve tenere conto anche di quello
 *  che sta fuori dal riquadro; il controllo passa all'`InputNumber` la sola
 *  {@link numberWidthForSize}. */
export function moneyWidthForSize(size?: number): number {
  return numberWidthForSize(size) + CURRENCY_GUTTER;
}

/** Parse a server-sent inline CSS string (e.g. contentStyle="text-align:center;")
 *  into a React style object. Mirrors ViewRenderer's cell-style parser. */
export function parseInlineStyle(styleStr?: string): CSSProperties | undefined {
  if (!styleStr) return undefined;
  const style: Record<string, string> = {};
  styleStr.split(';').forEach((rule) => {
    const idx = rule.indexOf(':');
    if (idx < 0) return;
    const prop = rule.slice(0, idx).trim();
    const val = rule.slice(idx + 1).trim();
    if (!prop || !val) return;
    const camel = prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    style[camel] = val;
  });
  return style as CSSProperties;
}

export interface CommonInputProps {
  id?: string;
  title?: string;
  disabled: boolean;
  status?: 'error';
  /** contentStyle del ViewItem, gia' convertito (vedi useCommonProps). */
  style?: CSSProperties;
}

/** Il rosso dell'obbligatorio (`status="error"`) di un campo.
 *
 *  Legacy gated the red border (the `nb-md` marker class) on
 *  `isMandatoryUI(...) && editable`: a mandatory field the user cannot fill
 *  must not be flagged, and booleans — mandatory by construction — were
 *  excluded outright. Mirror both here, matching withPostDecorations' star
 *  gating (SXADV-5663).
 *
 *  Il segno deve seguire quello che c'e' NEL CAMPO ADESSO, non l'ultimo valore
 *  arrivato dal server: Shell scrive le modifiche dei campi in una ref senza
 *  setState, quindi `control.value` resta quello di partenza fino al prossimo
 *  giro col server. Cosi' un obbligatorio appena compilato restava rosso, e uno
 *  appena svuotato non si accendeva (SXADV-5754.2). I control che tengono uno
 *  stato locale (testo, numero, data, combo) passano `liveValue`; chi non lo fa
 *  ricade sul valore del server. */
export function mandatoryStatus(
  control: UIControl,
  liveValue?: unknown,
): 'error' | undefined {
  const { mandatory, value, disabled, editable, type } = control;
  const isDisabled = !!disabled || editable === false;
  const showMandatory = !!mandatory && !isDisabled
    && type !== 'boolean' && type !== 'checkbox';
  if (!showMandatory) return undefined;
  const effective = liveValue !== undefined ? liveValue : value;
  return effective == null || effective === '' ? 'error' : undefined;
}

export function useCommonProps(
  control: UIControl,
  liveValue?: unknown,
): CommonInputProps {
  const { hint, disabled, editable } = control;
  const isDisabled = !!disabled || editable === false;
  return {
    id: controlDomId(control),
    title: hint,
    disabled: isDisabled,
    status: mandatoryStatus(control, liveValue),
    // contentStyle del ViewItem (allineamento, corsivo, grassetto). Il writer
    // legacy lo scriveva solo sulla <td> della cella di LISTA: nella form il
    // suo `<input>` prendeva `inputStyle`, e un `contentStyle` dichiarato su un
    // campo di dettaglio non faceva nulla — cosi' `totSchedaContabile` chiedeva
    // `text-align:right` da vent'anni senza ottenerlo. Qui l'attributo vale
    // anche nella form, dove allinea il TESTO dentro il riquadro: sulla cella
    // sposterebbe il riquadro invece del valore. Sono ~6 campi in tutto
    // (SXADV-5734). I control che si impongono uno `style` proprio devono
    // fonderlo per ultimo, cosi' quello che la view chiede vince.
    // inputStyle e' l'attributo del campo nella form (grassetto degli importi,
    // SXADV-5986); contentStyle per ultimo, vince.
    style: {
      ...parseInlineStyle(control.inputStyle as string | undefined),
      ...parseInlineStyle(control.style as string | undefined),
    },
  };
}

/** Returns a change handler that updates the field value and fires a server
 *  reload when the control carries `reload: true`. */
export function useControlChange(
  control: UIControl,
  onChange: FieldChange,
  onAction: (action: string, params?: Record<string, string>) => void,
): (value: unknown, caption?: FieldCaption) => void {
  const fieldName = getFieldName(control);
  const reload = control.reload;
  const command = (control.command as string) || 'Post';
  const navpath = (control.navpath as string) || '';
  const option1 = (control.option1 as string) || '';
  const domId = controlDomId(control);
  return useCallback(
    (val: unknown, caption?: FieldCaption) => {
      onChange(fieldName, val, caption);
      if (reload) {
        // Il fuoco da ridare dopo il ridisegno si legge all'arrivo della
        // risposta, non ora: un'uscita col Tab fa il commit col fuoco ancora
        // in transito, e leggerlo qui lo rimandava sul campo appena lasciato
        // (SXADV-5740.0). Qui si arma solo il ripiego: se una scelta da un
        // popup (calendario) ha lasciato il fuoco su <body>, torna a questo
        // campo (SXADV-5680).
        captureFocusBeforeReload(domId);
        // Let the reload return the fresh toolbar: it stages an edit, so the
        // server's dirty state changes and Annulla/Salva must reflect it (was
        // skipped for bandwidth, but that left Annulla stuck disabled after an
        // edit in the bottom panel).
        onAction(command, { navpath, option1 });
      }
    },
    [fieldName, reload, command, navpath, option1, onChange, onAction, domId],
  );
}

/** Like {@link useControlChange} but for free-typing inputs (text, number,
 *  money, …): the value is stored on every keystroke, yet the `reload`
 *  round-trip fires only on COMMIT (blur / Enter) — never per keystroke.
 *
 *  Legacy HTML `<input onchange>` fired on blur, so a `reload` field posted
 *  once with the final value. antd `Input`/`InputNumber` fire `onChange` on
 *  every keystroke; firing the reload there posted a Post per digit, whose
 *  responses re-rendered over the half-typed value — intermediate amounts
 *  ("più/meno zeri"), values snapping back to the server's, and clears that
 *  wouldn't stick (SXADV-5494). Returns a `store` handler for onChange and a
 *  `commit` handler for onBlur/onPressEnter. */
export function useCommitReload(
  control: UIControl,
  onChange: FieldChange,
  onAction: (action: string, params?: Record<string, string>) => void,
): { store: (value: unknown) => void; commit: () => void } {
  const fieldName = getFieldName(control);
  const reload = control.reload;
  const command = (control.command as string) || 'Post';
  const navpath = (control.navpath as string) || '';
  const option1 = (control.option1 as string) || '';
  const domId = controlDomId(control);
  const dirtyRef = useRef(false);
  const store = useCallback(
    (val: unknown) => {
      onChange(fieldName, val);
      dirtyRef.current = true;
    },
    [fieldName, onChange],
  );
  const commit = useCallback(() => {
    if (!reload || !dirtyRef.current) return;
    dirtyRef.current = false;
    captureFocusBeforeReload(domId);
    onAction(command, { navpath, option1 });
  }, [reload, command, navpath, option1, onAction, domId]);
  return { store, commit };
}
