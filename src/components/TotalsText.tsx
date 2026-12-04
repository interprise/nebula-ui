/**
 * Il testo di una cella dei totali (SXADV-5490), copiabile (SXADV-6340): il valore
 * si seleziona e si copia con Ctrl+C, il simbolo Σ/⌀ no, cosi' incollato in Excel
 * resta un numero. Un clic sul valore lo seleziona tutto, se non c'e' gia' una
 * selezione fatta trascinando. Che il clic non attivi la riga lo garantisce la
 * griglia: le righe dei totali (_isTotalsRow) e ROW_ACTIVATION_IGNORE in ListRenderer.
 * Lo stopPropagation qui ferma solo i gestori React dei contenitori.
 */
import React from 'react';
import { splitTotalsLine, TOTALS_LABEL } from './listTotals';

const selectValue = (e: React.MouseEvent<HTMLSpanElement>) => {
  const sel = window.getSelection();
  if (!sel || !sel.isCollapsed) return;
  sel.selectAllChildren(e.currentTarget);
};

const stop = (e: React.MouseEvent) => e.stopPropagation();

export const TotalsText = ({ text, title, align }: { text: string; title?: string; align?: 'left' | 'right' }) => {
  if (!text) return null;
  const right = align === 'right';
  const style: React.CSSProperties = { whiteSpace: 'pre', fontWeight: 600, ...(right ? { display: 'block', textAlign: 'right' } : {}) };
  // L'etichetta non e' un risultato: testo semplice, niente selezione al clic.
  if (text === TOTALS_LABEL) return <span className="list-totals-cell" title={title ?? text} style={style}>{text}</span>;
  return (
    <span
      className="list-totals-cell"
      title={title ?? text}
      onClick={stop}
      style={style}
    >
      {text.split('\n').map((line, i) => {
        const { prefix, value } = splitTotalsLine(line);
        // Fra una riga e l'altra un "\n": con white-space: pre e' l'a capo, e il testo
        // della cella resta «Σ …\n⌀ …» (SXADV-5490). Sta in uno span selezionabile:
        // nudo erediterebbe user-select: none da AG Grid e la copia di Σ e ⌀ insieme
        // incollerebbe i due valori attaccati.
        return (
          <React.Fragment key={i}>
            {i > 0 && <span style={{ userSelect: 'text' }}>{'\n'}</span>}
            {prefix && <span className="list-totals-prefix" style={{ userSelect: 'none' }}>{value ? prefix + ' ' : prefix}</span>}
            <span className="list-totals-value" style={{ userSelect: 'text', cursor: 'text' }} onClick={selectValue}>{value}</span>
          </React.Fragment>
        );
      })}
    </span>
  );
};
