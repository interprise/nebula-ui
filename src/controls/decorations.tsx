import React from 'react';
import { Checkbox } from 'antd';
import {
  PlusOutlined,
  LinkOutlined,
  StarFilled,
  OrderedListOutlined,
  FileSearchOutlined,
} from '@ant-design/icons';
import type { UIControl } from '../types/ui';
import { useSyncedState, negationFieldName } from './helpers';
import FieldHelpIcon from '../components/FieldHelpIcon';
import { helpIconKey } from '../components/fieldHelpKey';

/** Query "not" negation toggle. The raw `onChange` (Shell.handleFieldChange)
 *  writes to a ref without setState, so a controlled `checked={control.
 *  negationValue}` would never update — the box appeared unclickable
 *  (SXADV-5465.1). Hold the checked state locally and re-sync only when the
 *  server actually changes negationValue, mirroring the input controls. */
const NegationCheckbox: React.FC<{
  control: UIControl;
  fieldName: string;
  onChange?: (name: string, value: unknown) => void;
}> = ({ control, fieldName, onChange }) => {
  const [checked, setChecked] = useSyncedState(!!control.negationValue);
  return (
    <span className="negation-box">
      <span className="negation-label">not</span>
      <Checkbox
        checked={checked}
        onChange={(e) => {
          setChecked(e.target.checked);
          onChange?.(negationFieldName(fieldName), e.target.checked ? '1' : '');
        }}
      />
    </span>
  );
};

/** Wraps a control with post-decoration icons/widgets matching the Java addPostDecoration() output. */
export const withPostDecorations = (
  element: React.ReactNode,
  control: UIControl,
  pageType: number | undefined,
  onAction: (action: string, params?: Record<string, string>) => void,
  onChange?: (name: string, value: unknown) => void,
): React.ReactNode => {
  const navDesc = control.navigateView as { command: string; navpath: string; controlName: string } | undefined;
  const addDesc = control.navigateAdd as { command: string; navpath: string; controlName: string; withValue?: boolean } | undefined;
  // Server emits nav/add descriptors structurally (when the field's type
  // supports them); the client decides visibility based on whether the
  // field has a value. Show nav only when there's something to navigate
  // to; show add only when the slot is empty (user would create a new
  // target), unless the server already decided with a value (List: SXADV-6141).
  const hasValue = control.value != null && control.value !== '';
  const nav = navDesc && hasValue ? navDesc : undefined;
  const add = addDesc && (!hasValue || addDesc.withValue) ? addDesc : undefined;
  const hasLookup = control.editable && control.lookupViewName && control.navigateLookupCommand;
  const isMandatoryIcon = control.mandatory && control.editable
    && control.type !== 'boolean' && control.type !== 'checkbox';
  const hasNegation = control.negation && pageType === 0;
  const postPrompt = control.postPrompt;

  // La '?' di aiuto fuori da Redigi (SXADV aiuto-campo): ultima, come nel
  // legacy addPostDecoration. Il server non la manda mai insieme a docIcon.
  const help = control.docIcon ? undefined : control.helpIcon;

  // Lo <span> c'e' SEMPRE, anche senza icone: se comparisse e sparisse con
  // loro, React rimonterebbe il controllo alla risposta del Post, e il nodo
  // che aveva il fuoco uscirebbe dal documento. Link e "+" compaiono e
  // spariscono col valore — e in qualche resa del server anche i loro
  // descrittori (il "+" per riga di un List, il link della resa FULL) — quindi
  // l'unica struttura stabile e' quella che non dipende da nessuno dei due.
  // Senza icone lo <span> e' `display: contents` (.post-decorations-none): non
  // fa riquadro, e il campo si impagina come se fosse da solo nella cella.
  // Dopo una scelta col mouse dalla tendina di un lookup (Elemento di
  // Estrazioni Dati: vuoto senza icone, pieno col link) il fuoco restava su
  // <body>, o tornava solo se il ripristino arrivava dopo il rimontaggio
  // (SXADV-6353).
  const hasDecorations = nav || add || hasLookup || isMandatoryIcon || hasNegation || postPrompt || help;

  const fieldName = control.name || control.id || '';
  return (
    <span className={hasDecorations ? 'post-decorations' : 'post-decorations-none'}>
      {element}
      {/* Dopo il campo, come il legacy (addNegationCheckBox, SXADV-5647.4). */}
      {hasNegation && (
        <NegationCheckbox control={control} fieldName={fieldName} onChange={onChange} />
      )}
      {postPrompt && <span className="post-prompt">{postPrompt}</span>}
      {isMandatoryIcon && (
        control.mandatoryIcon === 'sequence'
          ? <OrderedListOutlined className="mandatory-icon" title="Obbligatorio (sequenza)" />
          : <StarFilled className="mandatory-icon" title="Obbligatorio" />
      )}
      {nav && (
        <LinkOutlined
          className="nav-icon"
          title="Apri dettaglio"
          onClick={() => onAction(nav.command, { navpath: nav.navpath, option1: nav.controlName })}
        />
      )}
      {hasLookup && (
        <FileSearchOutlined
          className="lookup-icon"
          title="Ricerca"
          // option1 must be the BARE control name: NavigateLookupCommand
          // resolves the source ViewItem via getItemByName (exact match on the
          // bare name). control.name is the wire-form "name.viewstateId" (and for
          // unported controls was even double-suffixed), so getItemByName missed
          // and NavigateLookupCommand NPE'd. Use the dedicated bare controlName
          // (falling back to name for pre-fix servers) — SXADV-5474 pattern.
          onClick={() => onAction(control.navigateLookupCommand!, { option1: (control.controlName as string) || fieldName })}
        />
      )}
      {add && (
        <PlusOutlined
          className="add-icon"
          title="Nuovo"
          onClick={() => onAction(add.command, { navpath: add.navpath, option1: add.controlName })}
        />
      )}
      {help && <FieldHelpIcon key={helpIconKey(help)} viewName={help.viewName} itemId={help.itemId} />}
    </span>
  );
};
