// src/pages/Dashboard/invoice/WalkInForm.jsx
//
// "CUSTOMER WITHOUT AN ACCOUNT" - the small form under step 1.
//
// An invoice needs a customer and a shipment. For somebody who has never used
// the website neither exists, so this asks for their name (and, if known,
// e-mail, phone and address), has the server make both, and hands the new
// shipment to `onCreated`. From there the editor works as it always does.

import { useState } from 'react';
import { createWalkInShipment } from '../../../api/invoiceEditor';
import { Field } from './ui';
import { useInvoiceText } from './useInvoiceText';

const EMPTY = { name: '', email: '', phone: '', address: '', language: 'nl' };

// Each language by its own name, so these are the same in every translation.
const LANGUAGES = [
  ['nl', 'Nederlands'],
  ['en', 'English'],
  ['pap', 'Papiamentu'],
];

/** @param {{ onCreated: (shipment: {id: number}) => void, disabled: boolean }} props */
export default function WalkInForm({ onCreated, disabled }) {
  const tr = useInvoiceText();
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const change = (name) => (event) => setPerson({ ...person, [name]: event.target.value });

  async function create() {
    if (!person.name.trim()) {
      setErrors({ name: tr('walkIn.nameRequired') });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const shipment = await createWalkInShipment(person);
      setOpen(false);
      setPerson(EMPTY);
      onCreated(shipment);
    } catch (failure) {
      // The server answers per field: { email: ['Enter a valid e-mail...'] }.
      const fields = failure?.fields ?? {};
      const found = {};
      for (const name of Object.keys(EMPTY)) {
        if (fields[name]) found[name] = [fields[name]].flat().join(' ');
      }
      setErrors(Object.keys(found).length > 0 ? found : { general: tr('common.genericError') });
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-sm btn-outline-primary" disabled={disabled} onClick={() => setOpen(true)}>
        {tr('walkIn.open')}
      </button>
    );
  }

  // Not a <form>: this sits inside the editor's own <form>, and HTML does not
  // allow one form inside another.
  return (
    <fieldset className="border rounded p-3" disabled={disabled || busy}>
      <p className="small text-muted">{tr('walkIn.intro')}</p>
      <div className="row g-2">
        <Field className="col-md-6" label={tr('walkIn.name')} error={errors.name}>
          {(props) => <input {...props} value={person.name} onChange={change('name')} maxLength={150} autoFocus />}
        </Field>
        <Field className="col-md-6" label={tr('walkIn.email')} hint={tr('walkIn.emailHint')} error={errors.email}>
          {(props) => <input {...props} type="email" value={person.email} onChange={change('email')} />}
        </Field>
        <Field className="col-md-6" label={tr('walkIn.phone')} error={errors.phone}>
          {(props) => <input {...props} type="tel" value={person.phone} onChange={change('phone')} />}
        </Field>
        <Field className="col-md-6" label={tr('walkIn.language')} error={errors.language}>
          {(props) => (
            <select {...props} className="form-select" value={person.language} onChange={change('language')}>
              {LANGUAGES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field className="col-12" label={tr('walkIn.address')} error={errors.address}>
          {(props) => <textarea {...props} rows={3} value={person.address} onChange={change('address')} />}
        </Field>
      </div>
      {errors.general && <div className="alert alert-danger py-2 small">{errors.general}</div>}
      <div className="d-flex gap-2">
        <button type="button" className="btn btn-sm btn-primary" onClick={create}>
          {busy ? tr('common.busy') : tr('walkIn.create')}
        </button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setOpen(false)}>
          {tr('common.cancel')}
        </button>
      </div>
    </fieldset>
  );
}
