import { useEffect, useReducer, useState } from 'react';
import { ColorPicker } from 'antd';
import type { AggregationColor } from 'antd/es/color-picker/color';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle, Color, BackgroundColor } from '@tiptap/extension-text-style';
import type { ControlComponent } from '../types';
import TextAreaControl from './TextAreaControl';
import { useCommonProps, useCommitReload, getFieldName } from '../helpers';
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
 *  butterebbe via: tabelle, immagini, `<font>`, `<center>`, un documento intero
 *  con `<style>`. Un template email HTML scritto a mano li ha spesso; si
 *  modificano come sorgente (SXADV-5948). I `<div>` restano all'editor, che li
 *  fa paragrafi: i banner del legacy ne hanno. */
const FOREIGN_HTML = /<\/?(?:table|tbody|thead|tfoot|tr|td|th|img|font|center|html|head|body|style|title|meta|iframe|form|input|map|area|video|audio|object|embed|svg)\b/i;

/** Un tag HTML vero, per nome: un `<Mario>` scritto come segnaposto non lo e'. */
const HTML_TAG = /<\/?(?:a|abbr|b|big|blockquote|body|br|caption|center|cite|code|col|colgroup|dd|del|div|dl|dt|em|font|h[1-6]|head|hr|html|i|img|ins|li|mark|meta|ol|p|pre|q|s|small|span|strike|strong|style|sub|sup|table|tbody|td|tfoot|th|thead|title|tr|tt|u|ul)(?:\s[^<>]*)?\/?>/i;

/** Come il server (EmailBodyFormat.htmlLinesToParagraphs): `& < >` scritti come
 *  entita', tranne le entita' gia' scritte; gli spazi ripetuti restano. */
const escapeLine = (text: string) =>
  text
    .replace(/&(?!(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/(?<= ) /g, '&nbsp;');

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

/** Il corpo si scrive come sorgente, non con l'editor. */
const needsSource = (value: string) =>
  FREEMARKER_DIRECTIVE.test(value) || FOREIGN_HTML.test(value) || hasForeignStyle(value);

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
  const initialValue = editorContent(typeof control.value === 'string' ? control.value : '');

  const editor = useEditor({
    // StarterKit brings bold/italic/underline/strike, headings, lists, quote,
    // hr and links. The text-style marks (Color/BackgroundColor) and TextAlign
    // round-trip the inline styles the legacy CKEditor emitted
    // (`<span style="background-color…/color…">`, `text-align:center`) so
    // editing an existing banner doesn't silently strip its formatting.
    extensions: [
      StarterKit,
      TextStyle,
      Color,
      BackgroundColor,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
    ],
    content: initialValue,
    editable: !disabled,
    onUpdate: ({ editor }) => {
      // Serialize to HTML; an empty document stores '' (not TipTap's "<p></p>")
      // so mandatory checks and "no home-page text" reads stay correct.
      store(editor.isEmpty ? '' : editor.getHTML());
    },
    onBlur: () => commit(),
  });

  // Re-sync when the server sends a different value (form reload / round-trip).
  // The parent writes field edits to a ref without setState, so `control.value`
  // only changes on a real server render — no keystroke feedback loop here.
  useEffect(() => {
    if (!editor) return;
    const incoming = editorContent(typeof control.value === 'string' ? control.value : '');
    const current = editor.isEmpty ? '' : editor.getHTML();
    if (incoming !== current) {
      editor.commands.setContent(incoming, { emitUpdate: false });
    }
  }, [editor, control.value]);

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  return (
    <div
      className={`htmlarea${disabled ? ' htmlarea-disabled' : ''}`}
      title={control.hint}
      style={{ width: '100%' }}
    >
      {editor && !disabled && (
        <HtmlAreaToolbar editor={editor} onSource={() => onSource(editor.isEmpty ? '' : editor.getHTML())} />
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

/** Minimal formatting toolbar. Kept intentionally small — banner HTML needs
 *  basic inline styling, headings, lists and links, not a full word processor.
 *  Niente "Paragrafo" (doppione: H1/H2 si tolgono ripremendoli) ne' "Citazione"
 *  (solo un rientro, e nelle email ogni client la disegna a modo suo): Elena li
 *  ha giudicati superflui (SXADV-6305.2). Le citazioni gia' salvate restano: lo
 *  StarterKit le conosce ancora. */
function HtmlAreaToolbar({ editor, onSource }: { editor: Editor; onSource: () => void }) {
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
      {/* Il sorgente HTML: per le direttive FreeMarker dei Template Email
          (`<#if>`, `<#list>`), che nell'editor diventerebbero testo (SXADV-5948). */}
      {b('</>', 'Sorgente HTML', false, onSource)}
    </div>
  );
}

export default HtmlAreaControl;
