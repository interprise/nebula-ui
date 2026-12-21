import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Input, InputNumber, DatePicker, Select, Checkbox } from 'antd';
import type { ICellEditorParams, ICellRendererParams } from 'ag-grid-community';
import dayjs from 'dayjs';
import { fetchComboOptions } from '../services/api';
import { parseFlexibleDate, usePickerOpen } from './helpers';

// Column metadata from server (attached via cellEditorParams / cellRendererParams)
interface ColMeta {
  type?: string;
  name?: string;
  size?: number;
  maxLength?: number;
  decimals?: number;
  format?: string;
  mandatory?: boolean;
  options?: { value: string; text: string }[];
  codeTableName?: string;
  remote?: boolean;
  controlName?: string;
  reload?: string;
  command?: string;
  option1?: string;
}

/** Text cell editor — wraps Ant Input */
export const TextCellEditor = React.forwardRef(
  (props: ICellEditorParams & { colMeta?: ColMeta }, ref) => {
    const [value, setValue] = useState(props.value ?? '');
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, []);

    React.useImperativeHandle(ref, () => ({
      getValue: () => value,
    }));

    return (
      <Input
        ref={inputRef as React.Ref<any>}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={props.colMeta?.maxLength}
        size="small"
        style={{ width: '100%', height: '100%' }}
      />
    );
  }
);
TextCellEditor.displayName = 'TextCellEditor';

/** Number cell editor — wraps Ant InputNumber */
export const NumberCellEditor = React.forwardRef(
  (props: ICellEditorParams & { colMeta?: ColMeta }, ref) => {
    const meta = props.colMeta;
    const precision = meta?.decimals ?? (meta?.type === 'money' ? 2 : undefined);
    const [value, setValue] = useState<number | null>(
      props.value != null && props.value !== '' ? Number(props.value) : null
    );
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, []);

    React.useImperativeHandle(ref, () => ({
      getValue: () => (value != null ? String(value) : ''),
    }));

    return (
      <InputNumber
        ref={inputRef as React.Ref<any>}
        value={value}
        onChange={(v) => setValue(v)}
        precision={precision}
        // Come nella form (SXADV-5653.2): niente frecce di incremento, ne' col
        // mouse ne' con su/giu' da tastiera — in una cella coprivano il valore
        // e il passo cadeva sulla parte intera anche con i decimali.
        controls={false}
        keyboard={false}
        size="small"
        style={{ width: '100%' }}
      />
    );
  }
);
NumberCellEditor.displayName = 'NumberCellEditor';

/** Date cell editor — wraps Ant DatePicker */
export const DateCellEditor = React.forwardRef(
  (props: ICellEditorParams & { colMeta?: ColMeta }, ref) => {
    const fmt = props.colMeta?.format || 'DD/MM/YYYY';
    const initial = (() => {
      if (!props.value) return null;
      const d = dayjs(props.value, fmt);
      return d.isValid() ? d : null;
    })();
    const [value, setValue] = useState<dayjs.Dayjs | null>(initial);
    const pickerRef = useRef<React.ComponentRef<typeof DatePicker>>(null);
    const pickerOpen = usePickerOpen(); // SXADV-5740.0: digitare non apre il calendario
    // Latest raw text the user typed, captured live. On Tab, AG Grid ends the
    // edit WITHOUT calling getValue() (verified), so we can't rely on it for a
    // typed-but-unpicked value like a bare day. We capture keystrokes and, on
    // blur, flex-parse and write straight into the row via setDataValue so the
    // value commits regardless of getValue (SXADV-5469).
    const rawRef = useRef<string | null>(null);

    useEffect(() => {
      const input = pickerRef.current?.nativeElement?.querySelector('input');
      if (!input) return;
      const onInput = () => { rawRef.current = input.value; };
      input.addEventListener('input', onInput);
      return () => input.removeEventListener('input', onInput);
    }, []);

    // Resolve the current committed value: flex-parse typed text, else the
    // value picked from the calendar popup.
    const resolve = () => {
      const raw = (rawRef.current ?? '').trim();
      const d = raw ? parseFlexibleDate(raw, fmt) : value;
      return d ? d.format(fmt) : '';
    };

    React.useImperativeHandle(ref, () => ({ getValue: resolve }));

    return (
      <DatePicker
        ref={pickerRef}
        {...pickerOpen}
        value={value}
        onChange={(d) => setValue(d)}
        onBlur={() => {
          if (rawRef.current == null) return; // nothing typed
          const colId = props.column?.getColId?.();
          if (colId) props.node?.setDataValue(colId, resolve());
        }}
        format={fmt}
        placeholder=""
        size="small"
        style={{ width: '100%' }}
        preserveInvalidOnBlur
        previewValue={false} // SXADV-6304: niente anteprima grigia, vedi DateControl
        autoFocus
      />
    );
  }
);
DateCellEditor.displayName = 'DateCellEditor';

/** Combo cell editor — Select with static options (CodeTable) */
export const ComboCellEditor = React.forwardRef(
  (props: ICellEditorParams & { colMeta?: ColMeta }, ref) => {
    const [value, setValue] = useState(props.value ?? '');
    const options = props.colMeta?.options || [];

    React.useImperativeHandle(ref, () => ({
      getValue: () => value,
    }));

    return (
      <Select
        value={value}
        onChange={(v) => setValue(v)}
        options={options.map((o) => ({ value: o.value, label: o.text }))}
        size="small"
        style={{ width: '100%' }}
        autoFocus
        defaultOpen
      />
    );
  }
);
ComboCellEditor.displayName = 'ComboCellEditor';

/** Remote combo cell editor — Select with async search */
export const RemoteComboCellEditor = React.forwardRef(
  (props: ICellEditorParams & { colMeta?: ColMeta; sid?: string }, ref) => {
    const [value, setValue] = useState(props.value ?? '');
    const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
    const [loading, setLoading] = useState(false);
    const meta = props.colMeta;
    const sid = props.sid || 'S1';
    // Get navpath from the row's view path context
    const navpath = (props as unknown as Record<string, unknown>).navpath as string || '';

    const handleSearch = useCallback(
      async (query: string) => {
        if (!meta?.controlName) return;
        setLoading(true);
        try {
          const results = await fetchComboOptions(navpath, meta.controlName, query, sid);
          setOptions(results.map((r) => ({ value: r.value, label: r.text })));
        } finally {
          setLoading(false);
        }
      },
      [meta?.controlName, navpath, sid]
    );

    // Initial load
    useEffect(() => {
      handleSearch('');
    }, [handleSearch]);

    React.useImperativeHandle(ref, () => ({
      getValue: () => value,
    }));

    return (
      <Select
        showSearch
        value={value}
        onChange={(v) => setValue(v)}
        onSearch={handleSearch}
        options={options}
        loading={loading}
        filterOption={false}
        size="small"
        style={{ width: '100%' }}
        autoFocus
        defaultOpen
      />
    );
  }
);
RemoteComboCellEditor.displayName = 'RemoteComboCellEditor';

/** Boolean cell renderer — display only, disabled checkbox prevents user interaction.
 *  AG Grid's singleClickEdit triggers BooleanCellEditor for toggling. */
export const BooleanCellRenderer: React.FC<ICellRendererParams> = (props) => {
  const val = props.value;
  const checked = val === 'true' || val === true || val === '1' || val === 'Y' || val === 'S';
  const field = props.colDef?.field;
  const colIdx = field ? parseInt(field.replace('col_', ''), 10) : NaN;
  const isEditable = !isNaN(colIdx) && !!props.node?.data?.[`_editable_${colIdx}`];
  // Render checkbox in a non-interactive wrapper so AG Grid receives cell clicks
  return (
    <span style={{ pointerEvents: 'none', display: 'inline-flex' }}>
      <Checkbox checked={checked} disabled={!isEditable} />
    </span>
  );
};

/** Cell editor for boolean columns — toggles the value when AG Grid enters edit mode
 *  via click (singleClickEdit) or Tab/Enter. Immediately stops editing after toggling. */
export const BooleanCellEditor = React.forwardRef(
  (props: ICellEditorParams & { onBooleanChange?: (field: string, value: string) => void }, ref) => {
    const val = props.value;
    const wasChecked = val === 'true' || val === true || val === '1' || val === 'Y' || val === 'S';
    const newVal = wasChecked ? 'false' : 'true';

    useEffect(() => {
      // Notify formValues of the toggled value
      const field = props.column?.getColId();
      if (props.onBooleanChange && field) {
        props.onBooleanChange(field, newVal);
      }
      // Exit edit mode on next tick (can't call during render/mount)
      setTimeout(() => props.stopEditing(), 0);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    React.useImperativeHandle(ref, () => ({
      getValue: () => newVal,
      isPopup: () => false,
      isCancelBeforeStart: () => false,
    }));

    return <Checkbox checked={!wasChecked} style={{ pointerEvents: 'none' }} />;
  }
);
BooleanCellEditor.displayName = 'BooleanCellEditor';

/** Maps control type to cell editor component name (registered with AG Grid) */
export function getCellEditorForType(type?: string): string | undefined {
  switch (type) {
    case 'text':
    case 'password':
      return 'textCellEditor';
    case 'number':
    case 'money':
      return 'numberCellEditor';
    case 'date':
      return 'dateCellEditor';
    case 'combo':
      return 'comboCellEditor';
    default:
      return undefined;
  }
}

/** Check if a control type should use a cell renderer instead of editor (e.g. boolean) */
export function isBooleanType(type?: string): boolean {
  return type === 'boolean' || type === 'checkbox';
}

/** Registry of custom cell editor components for AG Grid */
export const cellEditorComponents = {
  textCellEditor: TextCellEditor,
  numberCellEditor: NumberCellEditor,
  dateCellEditor: DateCellEditor,
  comboCellEditor: ComboCellEditor,
  remoteComboCellEditor: RemoteComboCellEditor,
  booleanCellEditor: BooleanCellEditor,
};
