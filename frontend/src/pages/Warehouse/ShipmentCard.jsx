// src/pages/Warehouse/ShipmentCard.jsx
//
// The parts of the package page (PackagePage) that change a shipment:
//
//   ShipmentCard      (default) in the top card: "Start intake sheet", an
//                     open problem with "Problem solved", and the products.
//   ProblemReport     the "Report a problem" button and its form, in the
//                     page's "Something wrong?" card.
//   StageCorrections  the stage buttons, tucked away under "More details".

import { useState } from 'react';
import {
  WAREHOUSE_STAGES,
  createIntakeSheet,
  reportShipmentProblem,
  resolveShipmentProblem,
  setWarehouseStage,
} from '../../api/staff';
import { errorMessage } from '../../api/warehouse';
import { fill } from '../../i18n/fill';
import { Banner } from '../Dashboard/ui';
import { formatDateTime } from '../Dashboard/format';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './Warehouse.module.css';
import ops from './Ops.module.css';

const T = 'dashboard.flow.card.';

function dims(line, t) {
  const sides = [line.length_cm, line.width_cm, line.height_cm];
  return sides.every((side) => side !== null)
    ? `${sides.map((side) => Number(side)).join(' × ')} cm`
    : t(`${T}notMeasured`);
}

/** Runs one save: remembers which button is busy and what went wrong. */
function useSave(onChange) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function run(what, call) {
    setBusy(what);
    setError('');
    try {
      onChange(await call());
      return true;
    } catch (caught) {
      setError(errorMessage(caught, t(`${T}saveError`), t));
      return false;
    } finally {
      setBusy('');
    }
  }

  return { busy, setBusy, error, setError, run };
}

/**
 * @param {{
 *   shipment: object,
 *   onChange: (shipment: object) => void,
 *   canStartIntake?: boolean,
 *   onIntakeStarted: () => void,
 * }} props
 */
export default function ShipmentCard({ shipment, onChange, canStartIntake = true, onIntakeStarted }) {
  const { t } = useLanguage();
  const { busy, setBusy, error, setError, run } = useSave(onChange);

  const { intake } = shipment;

  async function startIntake() {
    setBusy('intake');
    setError('');
    try {
      await createIntakeSheet({ reference: shipment.tracking_number, package: shipment.id });
      // The sheet then appears under this card (PackageIntake).
      await onIntakeStarted();
    } catch {
      setError(t(`${T}intakeError`));
    } finally {
      setBusy('');
    }
  }

  return (
    <div className={styles.shipmentBody}>
      {/* The intake sheet is where the warehouse does its work (measuring
          included). Once started it is on this page, so the button goes. */}
      {!intake && canStartIntake && (
        <button
          type="button"
          className={styles.intakeButton}
          disabled={busy === 'intake'}
          onClick={startIntake}
        >
          {busy === 'intake' ? t(`${T}starting`) : t(`${T}startIntake`)}
        </button>
      )}

      <Banner tone="error">{error}</Banner>

      {shipment.has_problem && (
        <div className={styles.problem} role="alert">
          <strong>{t(`${T}problem`)}</strong> {shipment.problem_note}
          <span className={styles.problemMeta}>
            {shipment.problem_reported_by && `${shipment.problem_reported_by} · `}
            {formatDateTime(shipment.problem_reported_at)}
          </span>
          <button
            type="button"
            className={styles.problemResolve}
            disabled={busy === 'resolve'}
            onClick={() => run('resolve', () => resolveShipmentProblem(shipment.id))}
          >
            {busy === 'resolve' ? t(`${T}clearing`) : t(`${T}solved`)}
          </button>
        </div>
      )}

      <section className={styles.products}>
        <h3 className={styles.productsTitle}>{t(`${T}products`)}</h3>
        {shipment.description ? (
          <p className={styles.productsText}>{shipment.description}</p>
        ) : (
          <p className={styles.productsEmpty}>{t(`${T}noDescription`)}</p>
        )}
        {intake?.lines?.length > 0 && (
          <ul className={styles.lines}>
            {intake.lines.map((line, index) => (
              <li key={index}>
                <strong>{line.quantity} ×</strong> {line.packaging || t(`${T}item`)} · {dims(line, t)}
                {line.weight_kg !== null && ` · ${fill(t(`${T}each`), { weight: Number(line.weight_kg) })}`}
                {line.note && <span className={styles.detailSub}>{line.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** "Report a problem": a note the office sees, for anything but damage. */
export function ProblemReport({ shipment, onChange }) {
  const { t } = useLanguage();
  const { busy, error, run } = useSave(onChange);
  const [reporting, setReporting] = useState(false);
  const [note, setNote] = useState('');

  async function submitProblem(event) {
    event.preventDefault();
    if (!note.trim()) return;
    if (await run('problem', () => reportShipmentProblem(shipment.id, note.trim()))) {
      setReporting(false);
      setNote('');
    }
  }

  if (!reporting) {
    return (
      <button type="button" className={ops.danger} onClick={() => setReporting(true)}>
        {shipment.has_problem ? t(`${T}changeProblem`) : t(`${T}reportProblem`)}
      </button>
    );
  }

  return (
    <>
      <Banner tone="error">{error}</Banner>
      <form className={styles.problemForm} onSubmit={submitProblem}>
        <label className={styles.profileField}>
          <span className={styles.productsTitle}>{t(`${T}whatWrong`)}</span>
          <textarea
            className={styles.problemInput}
            value={note}
            maxLength={500}
            rows={3}
            placeholder={t(`${T}placeholder`)}
            onChange={(event) => setNote(event.target.value)}
            autoFocus
          />
        </label>
        <div className={styles.cardActions}>
          <button type="submit" className={styles.dangerButton} disabled={busy === 'problem' || !note.trim()}>
            {busy === 'problem' ? t(`${T}saving`) : t(`${T}submitProblem`)}
          </button>
          <button type="button" className={styles.plainButton} onClick={() => setReporting(false)}>
            {t(`${T}cancel`)}
          </button>
        </div>
      </form>
    </>
  );
}

/** The stage buttons, for putting a package right when it is on the wrong one. */
export function StageCorrections({ shipment, onChange }) {
  const { t } = useLanguage();
  const { busy, error, run } = useSave(onChange);

  return (
    <>
      <Banner tone="error">{error}</Banner>
      <section>
        <h3 className={styles.productsTitle}>{t(`${T}moveTo`)}</h3>
        {/* The stage moves BY ITSELF as the work is done (scan, measure,
            then Mark ready on the package page; backend
            warehouse/operations.py "automatic stages"). These buttons are
            for corrections only. */}
        <p className={styles.productsEmpty}>{t(`${T}moveHelp`)}</p>
        <div className={styles.stageButtons}>
          {/* Only the stages this account may set; the server refuses the rest. */}
          {WAREHOUSE_STAGES.filter(
            (stage) =>
              stage.value === shipment.warehouse_stage ||
              (shipment.allowed_stages ?? []).includes(stage.value),
          ).map((stage) => {
            const current = stage.value === shipment.warehouse_stage;
            return (
              <button
                key={stage.value}
                type="button"
                aria-pressed={current}
                className={`${styles.stageButton} ${current ? styles.stageButtonCurrent : ''}`}
                disabled={current || Boolean(busy) || shipment.status === 'cancelled'}
                onClick={() => run(`stage-${stage.value}`, () => setWarehouseStage(shipment.id, stage.value))}
              >
                {busy === `stage-${stage.value}` ? t('dashboard.flow.common.saving') : t(`dashboard.flow.stages.${stage.value}`)}
              </button>
            );
          })}
        </div>
      </section>
    </>
  );
}
