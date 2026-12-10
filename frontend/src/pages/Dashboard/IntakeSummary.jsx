// src/pages/Dashboard/IntakeSummary.jsx
//
// The last step of the intake form: everything the worker filled in, on one
// screen, before pressing "Submit intake". Read only. Each part has an "Edit"
// button that goes back to that step, and says what is still missing there.

import { SHIPMENT_DETAILS } from '../../ocr/labelFields';
import { INTAKE_PACKAGING } from '../../api/staff';
import { isComplete } from './measure';
import styles from './Dashboard.module.css';
import { labelFor, usePageText } from './usePageText';

const dash = '—';
const text = (value) => (String(value ?? '').trim() === '' ? dash : String(value).trim());

/** 5.566 -> "5,57": the Dutch way, two decimals. */
function nl(value, digits) {
  return value === null || value === undefined
    ? dash
    : value.toLocaleString('nl-NL', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function Part({ title, open, onEdit, editText, children }) {
  return (
    <section className={styles.summaryPart}>
      <header className={styles.summaryHead}>
        <h3 className={styles.summaryTitle}>
          {open.length === 0 ? '✓' : '•'} {title}
        </h3>
        <button type="button" className={styles.linkButton} onClick={onEdit}>
          {editText}
        </button>
      </header>
      {children}
    </section>
  );
}

function Row({ label, value }) {
  return (
    <div className={styles.summaryRow}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/**
 * @param {{ draft: object, sheet: object, totals: object, steps: object[],
 *           missingOf: (step: object) => string[], onEdit: (step: object) => void }} props
 */
export default function IntakeSummary({ draft, sheet, totals, steps, missingOf, onEdit }) {
  const d = usePageText('intake');
  const dc = usePageText('intakeCamera');
  const dm = usePageText('measurements');
  const step = (key) => steps.find((item) => item.key === key);
  const open = (key) => missingOf(step(key));

  const check = (value) => d(`check.${value || 'blank'}`);
  const pieces = draft.measurements;
  const details = SHIPMENT_DETAILS.filter((key) => String(draft.shipment_details?.[key] ?? '').trim() !== '');
  const kind = (value) => (value ? labelFor(d, 'packaging', value, INTAKE_PACKAGING.find((o) => o.value === value)?.label ?? value) : dash);

  const warnings = (key) =>
    open(key).length > 0 && (
      <p className={styles.intakeHint}>{d('stillToFill', { fields: open(key).join(', ') })}</p>
    );

  return (
    <div className={styles.summary} data-testid="intake-summary">
      <Part title={d('step.shipment')} open={open('shipment')} onEdit={() => onEdit(step('shipment'))} editText={d('summaryEdit')}>
        <dl className={styles.summaryList}>
          <Row label={d('reference')} value={text(sheet.label)} />
          <Row label={d('supplier')} value={text(draft.supplier)} />
          <Row label={d('field.destination')} value={text(draft.destination)} />
          <Row label={d('sender')} value={text(draft.sender)} />
          <Row label={d('recipient')} value={text(draft.recipient)} />
          <Row label={d('remarks')} value={text(draft.notes)} />
          {details.map((key) => (
            <Row key={key} label={dc(`detail.${key}`)} value={text(draft.shipment_details[key])} />
          ))}
        </dl>
        {warnings('shipment')}
      </Part>

      <Part title={d('step.checks')} open={open('checks')} onEdit={() => onEdit(step('checks'))} editText={d('summaryEdit')}>
        <dl className={styles.summaryList}>
          <Row label={d('field.packed_well')} value={check(draft.packed_well)} />
          <Row label={d('field.damage_present')} value={check(draft.damage_present)} />
          <Row label={d('field.address_label_present')} value={check(draft.address_label_present)} />
          <Row label={d('remarks')} value={text(draft.check_notes)} />
        </dl>
        {warnings('checks')}
      </Part>

      <Part title={d('step.measure')} open={open('measure')} onEdit={() => onEdit(step('measure'))} editText={d('summaryEdit')}>
        {pieces.length === 0 ? (
          <p className={styles.intakeHint}>{dm('colliNothingYet')}</p>
        ) : (
          <table className={styles.summaryTable}>
            <thead>
              <tr>
                <th>{dm('colliSection')}</th>
                <th>{dm('kind')}</th>
                <th>{dm('dimensions')}</th>
                <th>{dm('actualWeight')}</th>
              </tr>
            </thead>
            <tbody>
              {pieces.map((line, index) => (
                <tr key={line.id ?? `new-${index}`} className={isComplete(line) && line.packaging ? undefined : styles.summaryIncomplete}>
                  <td>{index + 1}</td>
                  <td>{kind(line.packaging)}</td>
                  <td>
                    {['length_cm', 'width_cm', 'height_cm'].map((field) => text(line[field])).join(' × ')} cm
                  </td>
                  <td>{text(line.weight_kg)} kg</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className={styles.summaryTotals}>
          <strong>{totals.colli}</strong> {dm('colli')}
          {' · '}
          <strong>{nl(totals.volume, 2)}</strong> m³
          {' · '}
          <strong>{nl(totals.weight, 1)}</strong> kg
        </p>
        {draft.packaging === 'other' && <Row label={d('field.packaging_other')} value={text(draft.packaging_other)} />}
        {String(draft.dimensions_weight).trim() !== '' && (
          <p className={styles.intakeHint}>
            {d('extraNotes')}: {draft.dimensions_weight}
          </p>
        )}
        {warnings('measure')}
      </Part>
    </div>
  );
}
