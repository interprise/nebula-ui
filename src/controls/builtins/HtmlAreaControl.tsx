import { useEffect, useReducer, useRef, useState } from 'react';
import { ColorPicker } from 'antd';
import type { AggregationColor } from 'antd/es/color-picker/color';
import { useEditor, EditorContent, ResizableNodeView, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle, Color, BackgroundColor } from '@tiptap/extension-text-style';
import Image from '@tiptap/extension-image';
import type { ControlComponent } from '../types';
import TextAreaControl from './TextAreaControl';
import { useCommonProps, useCommitReload, getFieldName } from '../helpers';
import { useFeedback } from '../../hooks/feedback';
import { reduceImage, MAX_FIELD_BYTES } from './htmlImage';
import './HtmlAreaControl.css';

/** Rich-text (HTML) editor for the `HtmlArea` control type — e.g. the
 *  Info Banner "Testo Home Page" (banHpText). Backed by TipTap/ProseMirror;
 *  the stored field value is the serialized HTML (`editor.getHTML()`), matching
 *  the legacy ExtJS line which used CKEditor for the same field (SXADV-5526.1).
 *
 *  Value flow mirrors the other free-typing controls: keystrokes `store()` the
 *  HTML into the field ref on every change, and the optional `reload` round-trip
 *  fires only once on blur via `commit()` (see {@link useCommitReload}). */
/** Direttive FreeMarker (`<#if>`, `</#list>`, `<@macro/>`, `[#if]`): i Template
 *  Email le usano nel corpo, e l'editor rich-text non le conosce — le
 *  riscriverebbe come testo (`&lt;#if&gt;`) rompendo il template (SXADV-5948).
 *  Lo stesso per un'interpolazione con `< > &` dentro (`${(a > b)?c}`). */
const FREEMARKER_DIRECTIVE = /<\/?[#@]|\[\/?[#@]|\$\{[^}]*[<>&]/;

/** Contenuti HTML che l'editor non sa rappresentare e alla prima modifica
 *  butterebbe via: tabelle, `<font>`, `<center>`, un documento intero
 *  con `<style>`. Un template email HTML scritto a mano li ha spesso; si
 *  modificano come sorgente (SXADV-5948). I `<div>` restano all'editor, che li
 *  fa paragrafi: i banner del legacy ne hanno. Le immagini restano all'editor
 *  se sono di quelle che sa tenere (vedi hasForeignImage, SXADV-6314). */
const FOREIGN_HTML = /<\/?(?:table|tbody|thead|tfoot|tr|td|th|font|center|html|head|body|style|title|meta|iframe|form|input|map|area|video|audio|object|embed|svg)\b/i;

/** I soli tag che lo schema dell'editor conosce. Ogni altro tag di un valore
 *  HTML (`<sup>` e `<small>` di CKEditor, `<o:p>` di Word, `<label>`, `<script>`,
 *  un `<Mario>` scritto in mezzo all'HTML…) alla prima modifica sparirebbe:
 *  `m<sup>2</sup>` diventerebbe `m2`. Stesso elenco della UI legacy
 *  (htmleditor/src/rules.js, REMEDIATION-0812). */
const EDITOR_TAGS = new Set(('p br b strong i em u s strike del a span h1 h2 h3 h4 h5 h6 ul ol li '
  + 'blockquote pre code hr img div').split(' '));

function hasUnknownTag(value: string): boolean {
  for (const tag of value.matchAll(/<\/?([a-z][^\s/>]*)/gi)) {
    if (!EDITOR_TAGS.has(tag[1].toLowerCase())) return true;
  }
  return false;
}

/** Commenti (anche i condizionali `<!--[if mso]>` delle email), DOCTYPE, CDATA:
 *  l'editor li butta alla prima modifica, col contenuto del condizionale. */
const MARKUP_DECLARATION = /<!/;

/** Un'interpolazione FreeMarker dentro un tag, cioe' in un attributo
 *  (`style="color:${colore}"`): il browser scarterebbe lo stile non valido. */
const FREEMARKER_IN_TAG = /<[^>]*[$#]\{/;

/** I nomi dei tag HTML veri che un corpo puo' contenere. */
const HTML_TAG_NAMES = new Set(('a abbr b big blockquote body br caption center cite code col colgroup dd del div dl dt '
  + 'em font h1 h2 h3 h4 h5 h6 head hr html i img ins li mark meta ol p pre q s small span strike strong style '
  + 'sub sup table tbody td tfoot th thead title tr tt u ul').split(' '));

/** Un tag HTML vero, per nome: un `<Mario>` scritto come segnaposto non lo e'. */
const HTML_TAG = new RegExp(`</?(?:${[...HTML_TAG_NAMES].join('|')})(?:\\s[^<>]*)?/?>`, 'i');

/** Gli attributi che l'editor conserva, oltre a `style` (hasForeignStyle) e agli
 *  `<img>` (hasForeignImage). Sono anche quelli che l'editor stesso scrive: un
 *  link (`target`, `rel`), un elenco numerato che parte da 3 (`start`, `type`),
 *  un blocco di codice con linguaggio (`<code class="language-…">`), cosi' quel
 *  che l'editor salva si riapre nell'editor. Gli altri (`class`, `id`, `dir`,
 *  `lang`…) alla prima modifica sparirebbero. */
const LINK_HREF = /^\s*(?:(?:https?|ftps?|mailto|tel|callto|sms|cid|xmpp):|[^a-z\s]|[a-z0-9+.-]+(?:[^a-z+.:-]|$))/i;

const KEPT_ATTRS: Record<string, Record<string, RegExp>> = {
  // L'href che l'estensione Link accetta (isAllowedUri, protocolli di default):
  // uno vuoto, `file:` o `javascript:` lo scarta e il link diventa testo.
  a: { href: LINK_HREF, target: /[^]*/, rel: /[^]*/, class: /[^]*/, title: /[^]*/ },
  ol: { start: /^\d+$/, type: /^[1aAiI]$/ },
  code: { class: /^language-\S+$/ },
};

/** Un attributo che l'editor perderebbe, su un tag HTML vero (i nomi di
 *  HTML_TAG: un `<Nome Cognome>` e' un segnaposto, non un tag con un attributo).
 *  Anche un `<a>` senza href, che l'editor fa testo semplice, e la lingua di un
 *  `<code>` in linea: la tiene solo il blocco `<pre><code>`. */
function hasForeignAttr(value: string): boolean {
  for (const tag of value.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const name = tag[1].toLowerCase();
    if (name === 'img' || !HTML_TAG_NAMES.has(name)) continue;
    const kept = KEPT_ATTRS[name];
    const attrs = [...tag[2].matchAll(/([^\s=/]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)];
    if (name === 'a' && !attrs.some((attr) => attr[1].toLowerCase() === 'href')) return true;
    const inPre = name === 'code' && /<pre\b[^>]*>\s*$/i.test(value.slice(0, tag.index));
    for (const attr of attrs) {
      const attrName = attr[1].toLowerCase();
      if (attrName === 'style') continue;
      const rule = kept && Object.hasOwn(kept, attrName) && (name !== 'code' || inPre) ? kept[attrName] : null;
      if (!rule || !rule.test(attr[2] ?? attr[3] ?? attr[4] ?? '')) return true;
    }
  }
  return false;
}

/** Come il server (EmailBodyFormat.htmlLinesToParagraphs): `& < >` scritti come
 *  entita', tranne le entita' gia' scritte; gli spazi ripetuti restano. */
const escapeLine = (text: string) =>
  text
    .replace(/&(?!(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    // Senza lookbehind: Safari prima della 16.4 non lo legge.
    .replace(/ {2,}/g, (run) => ` ${'&nbsp;'.repeat(run.length - 1)}`);

/** Il valore da dare all'editor. Un corpo scritto come testo a capo (un template
 *  email nato "Testo", o salvato a capo in una TextArea) per l'HTML sarebbe una
 *  riga sola: le righe vuote separano i paragrafi, l'a capo singolo resta un a
 *  capo (SXADV-5948). Lo stesso fa il server in invio, quindi quello che si vede
 *  e' quello che parte. Il valore salvato non cambia finche' non si modifica. */
function editorContent(value: string): string {
  if (!value.includes('\n') || HTML_TAG.test(value)) return value;
  return value
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n[ \t]*\n\s*/)
    .map((block) => `<p>${escapeLine(block).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Gli stili che l'editor sa tenere, e solo dove li tiene: colore e sfondo sul
 *  testo (`<span>` di TextStyle), allineamento su paragrafi e titoli (TextAlign). */
const EDITOR_STYLES: Record<string, ReadonlySet<string>> = {
  span: new Set(['color', 'background-color']),
  p: new Set(['text-align']),
  ...Object.fromEntries(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((h) => [h, new Set(['text-align'])])),
};

/** Stili in linea che l'editor perderebbe (`font-family`, `margin`, un colore su
 *  un `<p>`…) o un attributo `align`: un HTML email scritto a mano ne e' pieno, e
 *  alla prima modifica nell'editor sparirebbero. I banner fatti con l'editor non
 *  ne hanno. */
function hasForeignStyle(value: string): boolean {
  for (const tag of value.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const attrs = tag[2];
    if (/(?:^|\s)align\s*=/i.test(attrs)) return true;
    const style = /(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    if (!style) continue;
    const allowed = EDITOR_STYLES[tag[1].toLowerCase()];
    for (const decl of (style[1] ?? style[2] ?? style[3]).split(';')) {
      const prop = decl.split(':')[0].trim().toLowerCase();
      if (prop && !allowed?.has(prop)) return true;
    }
  }
  return false;
}

/** Gli attributi di un `<img>` che l'estensione Image dell'editor conserva. */
const EDITOR_IMG_ATTRS = new Set(['src', 'alt', 'title', 'width', 'height']);

/** Le sole immagini che l'editor tiene: quelle messe col pulsante, cioe' un
 *  `data:` di un'immagine raster. Un'immagine da URL (esterno o relativo) non
 *  si incorpora in invio e in una mail resterebbe un link da "scaricare". */
const EDITOR_IMG_SRC = /^\s*data:image\/(?:png|jpe?g|gif|webp);base64,/i;

/** Un `<img>` che l'editor non sa tenere: un attributo che perderebbe (`style`,
 *  `align`, `border`, `usemap`…) o un src che non e' un'immagine incorporata.
 *  Le immagini messe con l'editor (SXADV-6314) restano all'editor; le altre si
 *  modificano come sorgente, come prima. */
function hasForeignImage(value: string): boolean {
  for (const tag of value.matchAll(/<img\b([^>]*)>/gi)) {
    let src = '';
    for (const attr of tag[1].matchAll(/([^\s=/]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const name = attr[1].toLowerCase();
      if (!EDITOR_IMG_ATTRS.has(name)) return true;
      if (name === 'src') src = attr[2] ?? attr[3] ?? attr[4] ?? '';
    }
    if (!EDITOR_IMG_SRC.test(src)) return true;
  }
  return false;
}

/** L'estensione Image che accetta solo le immagini incorporate: un'immagine da
 *  URL incollata da una pagina web non entra (come prima di SXADV-6314), cosi'
 *  il valore salvato si riapre sempre nell'editor e non nel sorgente. */
const EmbeddedImage = Image.extend({
  parseHTML() {
    return [{
      tag: 'img[src]',
      getAttrs: (el) => (EDITOR_IMG_SRC.test((el as HTMLElement).getAttribute('src') ?? '') ? null : false),
    }];
  },
  // Ridimensionabile trascinando un angolo (SXADV-6314.2). La vista del nodo
  // vive solo nell'editor: nel valore resta un <img> con width/height interi e
  // nient'altro, cosi' si riapre nell'editor (hasForeignImage) e Outlook, che
  // ignora i CSS, lo mostra alla stessa misura.
  addNodeView() {
    return ({ node, getPos, HTMLAttributes, editor }) => {
      const img = document.createElement('img');
      for (const [key, val] of Object.entries(HTMLAttributes)) {
        if (val != null && key !== 'width' && key !== 'height') img.setAttribute(key, String(val));
      }
      const view = new ResizableNodeView({
        element: img,
        editor,
        node,
        getPos,
        onCommit: (rawWidth, rawHeight) => {
          const pos = getPos();
          if (pos === undefined || !editor.isEditable) return;
          const width = Math.round(rawWidth);
          const height = Math.round(rawHeight);
          // Un clic sulla maniglia senza trascinare chiama comunque il commit:
          // non deve scrivere una misura che l'utente non ha scelto (ne' una
          // misura nulla, se l'immagine non e' ancora disegnata).
          const cur = getPos() === pos ? editor.state.doc.nodeAt(pos) : null;
          if (!width || !height || (cur && cur.attrs.width === width && cur.attrs.height === height)) return;
          // Il fuoco all'editor: le maniglie si afferrano anche senza esserci
          // dentro, e Canc deve poi agire sull'immagine. updateAttributes
          // rimpiazza il nodo e la selezione ricade nel testo: la si rimette,
          // cosi' l'immagine resta evidenziata per un altro trascinamento.
          editor.chain().focus().setNodeSelection(pos)
            .updateAttributes(this.name, { width, height })
            .setNodeSelection(pos).run();
        },
        onUpdate: (updated) => {
          if (updated.type !== node.type) return false;
          // Un src diverso ricrea la vista; la misura la rimette la vista a
          // ogni aggiornamento (anche dopo un annulla).
          const { width, height } = updated.attrs;
          img.style.width = width ? `${width}px` : '';
          img.style.height = height ? `${height}px` : '';
          return updated.attrs.src === node.attrs.src;
        },
        options: {
          directions: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
          min: { width: IMAGE_MIN_WIDTH, height: 1 },
          max: { width: IMAGE_DISPLAY_WIDTH, height: Number.MAX_SAFE_INTEGER },
          preserveAspectRatio: true,
        },
      });
      // In sola lettura niente maniglie: la vista le monta sempre e le toglie
      // solo al primo cambio di modificabilita'.
      if (!editor.isEditable) (view as unknown as { removeHandles?: () => void }).removeHandles?.();
      return view;
    };
  },
});

/** Un testo scritto a capo senza nessun tag HTML vero: editorContent lo mostra
 *  come testo (con `< > &` come entita'), quindi un `<Mario>` o un `<VAR>` scritti
 *  come segnaposto restano visibili e non c'e' markup da perdere (SXADV-5948). */
const isPlainText = (value: string) => value.includes('\n') && !HTML_TAG.test(value);

/** Il corpo si scrive come sorgente, non con l'editor. */
const needsSource = (value: string) =>
  FREEMARKER_DIRECTIVE.test(value) || (!isPlainText(value) && (
    FOREIGN_HTML.test(value) || MARKUP_DECLARATION.test(value) || FREEMARKER_IN_TAG.test(value)
    || hasUnknownTag(value) || hasForeignStyle(value) || hasForeignImage(value) || hasForeignAttr(value)));

/** La larghezza a cui un'immagine si mostra (attributo `width`): i pixel veri
 *  restano fino a 1200 per gli schermi densi, ma Outlook ignora i CSS e senza
 *  attributo la mostrerebbe a grandezza piena, oltre la colonna di una mail. */
const IMAGE_DISPLAY_WIDTH = 600;

/** Sotto questa larghezza un'immagine trascinata non scende: resta afferrabile. */
const IMAGE_MIN_WIDTH = 40;

const HtmlAreaControl: ControlComponent = (props) => {
  const value = typeof props.control.value === 'string' ? props.control.value : '';
  // Il sorgente scelto col pulsante, con il testo che c'era nell'editor in quel
  // momento: vale finche' il server non manda un valore diverso.
  const [source, setSource] = useState<{ from: unknown; html: string } | null>(null);
  if (source && source.from === props.control.value) {
    return <TextAreaControl {...props} control={{ ...props.control, value: source.html, rows: props.control.rows || 12 }} />;
  }
  if (needsSource(value)) return <TextAreaControl {...props} control={{ ...props.control, rows: props.control.rows || 12 }} />;
  return <RichHtmlArea {...props} onSource={(html) => setSource({ from: props.control.value, html })} />;
};

const RichHtmlArea = ({
  control, onAction, onChange, onSource,
}: Parameters<ControlComponent>[0] & { onSource: (html: string) => void }) => {
  const { disabled } = useCommonProps(control);
  const { store, commit } = useCommitReload(control, onChange, onAction);
  const fieldName = getFieldName(control);
  const feedback = useFeedback();
  // L'editor nasce dopo gli handler che lo usano: lo si legge da una ref.
  const editorRef = useRef<Editor | null>(null);
  const insertFiles = (files: FileList | null | undefined, pos?: number): boolean => {
    const images = Array.from(files ?? []).filter((f) => f.type.startsWith('image/'));
    if (!images.length || !editorRef.current) return false;
    void insertImages(editorRef.current, images, feedback.error, pos);
    return true;
  };
  // L'ultimo valore entro il limite: un incolla di HTML con immagini (anche
  // copiate dallo stesso editor) non passa dal pulsante, e va fermato qui.
  // null = non ancora misurato: il primo valore (quello del server) si accetta
  // sempre, anche se e' gia' oltre il limite, e si puo' solo accorciare.
  const lastAccepted = useRef<string | null>(null);
  const rawValue = typeof control.value === 'string' ? control.value : '';
  const initialValue = editorContent(rawValue);
  // Aprire non e' modificare (REMEDIATION-0812). L'editor riscrive l'HTML che
  // riceve (`<b>` -> `<strong>`, `&egrave;` -> `è`, testo a capo -> `<p>`):
  // "modificato" vuol dire diverso da come l'editor ha mostrato il valore
  // all'apertura (`baseline`), e finche' non lo e' il campo tiene il valore del
  // server (`original`) e onChange non parte. Una modifica annullata fino a
  // tornare li' rimette il valore del server.
  const baseline = useRef<string | null>(null);
  const original = useRef(rawValue);
  const changed = useRef(false);

  const editor = useEditor({
    // StarterKit brings bold/italic/underline/strike, headings, lists, quote,
    // hr and links. The text-style marks (Color/BackgroundColor) and TextAlign
    // round-trip the inline styles the legacy CKEditor emitted
    // (`<span style="background-color…/color…">`, `text-align:center`) so
    // editing an existing banner doesn't silently strip its formatting.
    extensions: [
      // trailingNode: false. Altrimenti un contenuto che finisce con un elenco,
      // un titolo o un <hr> riceve un <p></p> in fondo alla prima transazione:
      // l'HTML non torna piu' quello dell'apertura (nemmeno annullando) e il
      // campo risulta modificato (REMEDIATION-0812).
      StarterKit.configure({ trailingNode: false }),
      TextStyle,
      Color,
      BackgroundColor,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      // In linea, come le scriveva CKEditor: un'immagine dentro un paragrafo
      // resta li' e non lo spezza (SXADV-6314).
      EmbeddedImage.configure({ inline: true, allowBase64: true }),
    ],
    editorProps: {
      // Immagini incollate o trascinate: stessa riduzione del pulsante.
      // I file degli appunti solo se non c'e' testo: Word ed Excel su Windows
      // mettono accanto all'HTML anche un'immagine della selezione, e il
      // paragrafo incollato diventerebbe una foto del paragrafo.
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        if (!data || data.getData('text/plain').trim()) return false;
        return insertFiles(data.files);
      },
      // Trascinata: nel punto in cui la si lascia, non dove era il cursore.
      handleDrop: (view, event) => {
        const drag = event as DragEvent;
        const pos = view.posAtCoords({ left: drag.clientX, top: drag.clientY })?.pos;
        return insertFiles(drag.dataTransfer?.files, pos);
      },
    },
    content: initialValue,
    editable: !disabled,
    onCreate: ({ editor }) => {
      lastAccepted.current = editor.isEmpty ? '' : editor.getHTML();
      baseline.current = lastAccepted.current;
    },
    onUpdate: ({ editor }) => {
      // Serialize to HTML; an empty document stores '' (not TipTap's "<p></p>")
      // so mandatory checks and "no home-page text" reads stay correct.
      const html = editor.isEmpty ? '' : editor.getHTML();
      // Oltre il limite (e cresciuto): si torna all'ultimo valore buono e lo si
      // dice. Un testo gia' oltre il limite si puo' sempre accorciare.
      const last = lastAccepted.current;
      if (last !== null && html.length > MAX_FIELD_BYTES && html.length > last.length) {
        editor.commands.setContent(last, { emitUpdate: false });
        feedback.error(fieldTooLarge());
        return;
      }
      lastAccepted.current = html;
      if (html === baseline.current) {
        if (!changed.current) return;
        changed.current = false;
        store(original.current);
        return;
      }
      changed.current = true;
      store(html);
    },
    onBlur: () => commit(),
  });
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Re-sync when the server sends a different value (form reload / round-trip).
  // The parent writes field edits to a ref without setState, so `control.value`
  // only changes on a real server render — no keystroke feedback loop here.
  useEffect(() => {
    if (!editor) return;
    const incoming = editorContent(typeof control.value === 'string' ? control.value : '');
    const current = editor.isEmpty ? '' : editor.getHTML();
    if (incoming !== current) {
      // Fuori dalla cronologia: un Ctrl+Z non deve riportare il valore di prima,
      // che l'editor salverebbe come modifica (REMEDIATION-0812).
      editor.chain()
        .command(({ tr }) => { tr.setMeta('addToHistory', false); return true; })
        .setContent(incoming, { emitUpdate: false })
        .run();
      lastAccepted.current = editor.isEmpty ? '' : editor.getHTML();
    }
    // Un valore del server e' una nuova apertura.
    original.current = typeof control.value === 'string' ? control.value : '';
    baseline.current = editor.isEmpty ? '' : editor.getHTML();
    changed.current = false;
  }, [editor, control.value]);

  useEffect(() => {
    // setEditable emette un 'update' anche senza modifiche: serve, perche' le
    // maniglie delle immagini (ResizableNodeView) si accendono e spengono su
    // quell'evento. Non cambia l'HTML, quindi onUpdate non lo conta come
    // modifica (confronto con baseline).
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  return (
    <div
      className={`htmlarea${disabled ? ' htmlarea-disabled' : ''}`}
      title={control.hint}
      style={{ width: '100%' }}
    >
      {editor && !disabled && (
        <HtmlAreaToolbar
          editor={editor}
          // Non modificato: il sorgente e' il valore del server, non la sua
          // riscrittura da parte dell'editor.
          onSource={() => onSource(changed.current ? (editor.isEmpty ? '' : editor.getHTML()) : original.current)}
        />
      )}
      <EditorContent editor={editor} id={control.id || fieldName} />
    </div>
  );
};

interface BtnProps {
  label: string;
  title: string;
  active?: boolean;
  onClick: () => void;
}

function ToolbarButton({ label, title, active, onClick }: BtnProps) {
  return (
    <button
      type="button"
      title={title}
      className={active ? 'is-active' : undefined}
      // Keep focus in the editor so a selection-based command (bold/link) still
      // has a selection to act on.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

/** Preset swatches offered in the colour pickers — the common set plus the
 *  cyan/green/yellow highlights the legacy banners already use. */
const COLOR_PRESETS = [
  '#000000', '#595959', '#8c8c8c', '#bfbfbf', '#ffffff',
  '#ff0000', '#fa8c16', '#fadb14', '#00ff00', '#52c41a',
  '#00ffff', '#1677ff', '#722ed1', '#eb2f96', '#f5222d',
];

/** A toolbar colour picker (antd) that applies a `textStyle` colour attribute
 *  to the current selection. `attr` is the mark attribute we read to show the
 *  active swatch; `apply`/`clear` run the matching TipTap command. The trigger
 *  button mirrors the other toolbar buttons; the selection survives the popup
 *  because ProseMirror keeps its selection on blur and each command re-`focus()`es. */
function ColorTrigger({
  editor, title, label, attr, apply, clear,
}: {
  editor: Editor;
  title: string;
  label: string;
  attr: 'color' | 'backgroundColor';
  apply: (hex: string) => void;
  clear: () => void;
}) {
  const current = (editor.getAttributes('textStyle')[attr] as string) || undefined;
  // Controlled open so the popup closes as soon as a colour is chosen — the
  // legacy CKEditor picker dismissed on selection; leaving it open forces an
  // extra click-away.
  const [open, setOpen] = useState(false);
  return (
    <ColorPicker
      value={current}
      open={open}
      onOpenChange={setOpen}
      allowClear
      disabledAlpha
      presets={[{ label: 'Colori', colors: COLOR_PRESETS }]}
      onChangeComplete={(c: AggregationColor) => { apply(c.toHexString()); setOpen(false); }}
      onClear={() => { clear(); setOpen(false); }}
    >
      <button
        type="button"
        title={title}
        style={current ? { borderBottom: `3px solid ${current}`, height: 26 } : undefined}
      >
        {label}
      </button>
    </ColorPicker>
  );
}

/** Il messaggio quando il campo supererebbe MAX_FIELD_BYTES. */
const fieldTooLarge = () =>
  `Il testo con le immagini supererebbe ${Math.round(MAX_FIELD_BYTES / 1024)} KB: `
  + 'l\'immagine non è stata inserita. Usarne di più piccole o meno numerose.';

/** Il testo alternativo: il nome del file, non quello generico degli appunti. */
const altFromFile = (name: string) => {
  const base = name.replace(/\.[^.]+$/, '');
  return /^image$/i.test(base) ? '' : base;
};

/**
 * Riduce e inserisce le immagini nel punto del cursore (o in `pos`, dove sono
 * state lasciate). Se il campo supererebbe MAX_FIELD_BYTES l'immagine non entra
 * e l'utente lo sa: oltre quella misura il post del form verrebbe rifiutato da
 * Tomcat (HTTP 400). Il valore e' sorvegliato anche in onUpdate, per l'HTML
 * incollato.
 */
async function insertImages(editor: Editor, files: File[], showError: (text: string) => void, pos?: number) {
  let at = pos;
  for (const file of files) {
    let reduced;
    try {
      reduced = await reduceImage(file);
    } catch (e) {
      showError(e instanceof Error ? e.message : String(e));
      return;
    }
    if (editor.isDestroyed) return;
    const current = editor.isEmpty ? 0 : editor.getHTML().length;
    if (current + reduced.src.length > MAX_FIELD_BYTES) {
      showError(fieldTooLarge());
      return;
    }
    const width = Math.min(reduced.width, IMAGE_DISPLAY_WIDTH);
    const height = Math.round((reduced.height * width) / reduced.width);
    const image = { src: reduced.src, alt: altFromFile(file.name), width, height };
    const chain = editor.chain().focus();
    if (at !== undefined && at <= editor.state.doc.content.size) chain.setTextSelection(at);
    chain.setImage(image).run();
    at = undefined; // le successive seguono la prima
  }
}

/** Minimal formatting toolbar. Kept intentionally small — banner HTML needs
 *  basic inline styling, headings, lists and links, not a full word processor.
 *  Niente "Paragrafo" (doppione: H1/H2 si tolgono ripremendoli) ne' "Citazione"
 *  (solo un rientro, e nelle email ogni client la disegna a modo suo): Elena li
 *  ha giudicati superflui (SXADV-6305.2). Le citazioni gia' salvate restano: lo
 *  StarterKit le conosce ancora. */
function HtmlAreaToolbar({ editor, onSource }: { editor: Editor; onSource: () => void }) {
  const feedback = useFeedback();
  // Callback ref in uno stato: l'handler del pulsante non legge una ref.
  const [fileInput, setFileInput] = useState<HTMLInputElement | null>(null);
  // Force a re-render on every editor transaction so button active-state tracks
  // the current selection.
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    editor.on('transaction', force);
    editor.on('selectionUpdate', force);
    return () => {
      editor.off('transaction', force);
      editor.off('selectionUpdate', force);
    };
  }, [editor]);

  const setLink = () => {
    const prev = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt('URL del link:', prev || 'https://');
    if (url === null) return; // cancelled
    if (url === '') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  };

  const b = (label: string, title: string, active: boolean, onClick: () => void) => (
    <ToolbarButton label={label} title={title} active={active} onClick={onClick} />
  );

  return (
    <div className="htmlarea-toolbar">
      {b('B', 'Grassetto', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run())}
      {b('I', 'Corsivo', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run())}
      {b('U', 'Sottolineato', editor.isActive('underline'), () => editor.chain().focus().toggleUnderline().run())}
      {b('S', 'Barrato', editor.isActive('strike'), () => editor.chain().focus().toggleStrike().run())}
      <span className="htmlarea-sep" />
      {b('H1', 'Titolo 1', editor.isActive('heading', { level: 1 }), () =>
        editor.chain().focus().toggleHeading({ level: 1 }).run())}
      {b('H2', 'Titolo 2', editor.isActive('heading', { level: 2 }), () =>
        editor.chain().focus().toggleHeading({ level: 2 }).run())}
      <span className="htmlarea-sep" />
      {b('• List', 'Elenco puntato', editor.isActive('bulletList'), () =>
        editor.chain().focus().toggleBulletList().run())}
      {b('1. List', 'Elenco numerato', editor.isActive('orderedList'), () =>
        editor.chain().focus().toggleOrderedList().run())}
      <span className="htmlarea-sep" />
      {b('⯇', 'Allinea a sinistra', editor.isActive({ textAlign: 'left' }), () =>
        editor.chain().focus().setTextAlign('left').run())}
      {b('≡', 'Centra', editor.isActive({ textAlign: 'center' }), () =>
        editor.chain().focus().setTextAlign('center').run())}
      {b('⯈', 'Allinea a destra', editor.isActive({ textAlign: 'right' }), () =>
        editor.chain().focus().setTextAlign('right').run())}
      <span className="htmlarea-sep" />
      <ColorTrigger
        editor={editor}
        title="Colore testo"
        label="A"
        attr="color"
        apply={(hex) => editor.chain().focus().setColor(hex).run()}
        clear={() => editor.chain().focus().unsetColor().run()}
      />
      <ColorTrigger
        editor={editor}
        title="Colore sfondo"
        label="🖍"
        attr="backgroundColor"
        apply={(hex) => editor.chain().focus().setBackgroundColor(hex).run()}
        clear={() => editor.chain().focus().unsetBackgroundColor().run()}
      />
      <span className="htmlarea-sep" />
      {b('🔗', 'Inserisci/modifica link', editor.isActive('link'), setLink)}
      {b('⏎', 'Linea orizzontale', false, () => editor.chain().focus().setHorizontalRule().run())}
      {b('⨯', 'Rimuovi formattazione', false, () =>
        editor.chain().focus().unsetAllMarks().clearNodes().run())}
      <span className="htmlarea-sep" />
      {b('🖼', 'Inserisci immagine', false, () => fileInput?.click())}
      <input
        ref={setFileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void insertImages(editor, files, feedback.error);
        }}
      />
      {/* Il sorgente HTML: per le direttive FreeMarker dei Template Email
          (`<#if>`, `<#list>`), che nell'editor diventerebbero testo (SXADV-5948). */}
      {b('</>', 'Sorgente HTML', false, onSource)}
    </div>
  );
}

export default HtmlAreaControl;
