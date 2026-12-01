// src/pages/Dashboard/offer/OfferEditor.jsx
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/offers/new  (?quote=<id> starts from a request)
//                 /dashboard/offers/<id>
//   Who can open: office staff
//   Linked from:  the Offers list, the quote request pop-up
//   Backend:      api/offers.js
//
// THE OFFER BUILDER, laid out like the invoice editor and sharing its charge
// list and totals:
//
//   1. who it is for   name, address, e-mail, language of the e-mail
//   2. the shipment    freight, ports, goods, pieces, weight, volume
//   3. the charges     the same buttons and lines as on an invoice
//   4. VAT and total
//
// The rules (the server enforces each one):
//   - only an admin may change the name, once the offer has one from a quote
//     request or has been saved;
//   - the price is valid between the days picked in the calendar, or else
//     for 30 days from the day it is sent;
//   - a sent offer is read-only. "Make a new offer" copies it to a new draft.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getInvoiceConfig, pdfBlobFromBase64 } from '../../../api/invoiceEditor';
import {
  copyOffer,
  deleteOffer,
  getOffer,
  getOfferDefaults,
  linkOffer,
  offerPdfUrl,
  previewOffer,
  saveOffer,
  sendOffer,
} from '../../../api/offers';
import { listCustomers } from '../../../api/staff';
import { formatDate } from '../format';
import ChargesSection from '../invoice/ChargesSection';
import { computeInvoice, defaultPort, portsFor } from '../invoice/invoiceForm';
import SummarySection from '../invoice/SummarySection';
import { BootstrapScope, ConfirmDialog, Field, SearchSelect } from '../invoice/ui';
import { usePageText } from '../usePageText';
import {
  formFromDefaults,
  formFromOffer,
  recipientFromCustomer,
  toOfferBody,
  validateOffer,
} from './offerForm';
import cards from '../invoice/editorCards.module.css';
import styles from './OfferEditor.module.css';
import ProfileLink from './ProfileLink';
import RequestMessages from './RequestMessages';
import { addDays } from './calendarDays';
import ValidityCalendar from './ValidityCalendar';

const LANGUAGES = [
  ['nl', 'Nederlands'],
  ['en', 'English'],
  ['pap', 'Papiamentu'],
];

/** The server's per-field messages as one flat list of sentences. */
function serverMessages(failure, fallback) {
  const flat = (value) =>
    value && typeof value === 'object' ? Object.values(value).flatMap(flat) : [String(value)];
  const found = failure?.fields ? flat(failure.fields) : [];
  return found.length > 0 ? found : [fallback];
}

/** '2026-12-31' as a local date (a bare day would be read as UTC). */
const localDay = (iso) => new Date(`${iso}T00:00:00`);

export default function OfferEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  // A fresh editor for every offer, so nothing typed in one shows in another.
  return <OfferEditor key={id ?? `new-${params.get('quote')}`} id={id} quoteId={params.get('quote')} />;
}

/** The numbered square in front of a card's heading. */
function Step({ number }) {
  return (
    <span className={cards.step} aria-hidden="true">
      {number}
    </span>
  );
}

function OfferEditor({ id, quoteId }) {
  const d = usePageText('offers');
  const navigate = useNavigate();

  const [config, setConfig] = useState(null);
  const [form, setForm] = useState(null);
  const [offer, setOffer] = useState(null); // the saved offer, once there is one
  const [start, setStart] = useState(null); // GET defaults/, for a new offer
  const [loadFailed, setLoadFailed] = useState(false);

  const [busy, setBusy] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [serverErrors, setServerErrors] = useState([]);
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null); // 'send' | 'delete' | null
  const [pdfUrl, setPdfUrl] = useState('');
  // Who it is for: 'type' (write it yourself) or 'choose' (an existing customer).
  const [recipient, setRecipient] = useState('type');

  useEffect(() => {
    let cancelled = false;
    Promise.all([getInvoiceConfig(), id ? getOffer(id) : getOfferDefaults(quoteId)]).then(
      ([loadedConfig, loaded]) => {
        if (cancelled) return;
        setConfig(loadedConfig);
        if (id) {
          setOffer(loaded);
          setForm(formFromOffer(loaded));
        } else {
          setStart(loaded);
          setForm(formFromDefaults(loaded, loadedConfig));
        }
      },
      () => !cancelled && setLoadFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [id, quoteId]);

  // The same function every render, so the search box does not search again
  // each time the form changes.
  const searchCustomers = useCallback(async (text) => {
    const page = await listCustomers({ search: text, erased: 'false', page_size: 15 });
    return page.results;
  }, []);

  // The preview's temporary address is released when it is replaced or closed.
  useEffect(() => () => pdfUrl && URL.revokeObjectURL(pdfUrl), [pdfUrl]);

  const editable = !offer || offer.can_edit;
  // A sent offer keeps the VAT rate it was sent with, whatever the settings
  // say today.
  const settings = useMemo(() => {
    if (!config || editable) return config?.settings;
    return { ...config.settings, standard_vat_rate: offer.vat_rate, export_vat_rate: offer.vat_rate };
  }, [config, editable, offer]);
  const computed = useMemo(
    () => (form && settings ? computeInvoice(form, settings) : null),
    [form, settings],
  );

  if (loadFailed) {
    return (
      <BootstrapScope>
        <div className="alert alert-danger m-3">{d('loadFailed')}</div>
        <Link to="/dashboard/offers">{d('back')}</Link>
      </BootstrapScope>
    );
  }
  if (!config || !form || !computed) {
    return (
      <BootstrapScope>
        <p className="text-muted p-3">{d('loading')}</p>
      </BootstrapScope>
    );
  }

  const canRename = offer ? offer.can_rename : start.can_rename;
  // The name is settled once it came from a quote request or was saved.
  const nameLocked = !canRename && Boolean(offer || start?.quote);
  const validDays = offer?.valid_days ?? start?.valid_days ?? 30;
  const disabled = !editable || Boolean(busy);
  // Choosing a customer changes the name, so it follows the same rule.
  const canChoose = editable && !nameLocked;
  const choosing = canChoose && recipient === 'choose';
  const validation = validateOffer(form);
  const message = (key) => d(`errors.${key}`);
  const translate = (keys) =>
    Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, message(key)]));
  const errors = showErrors ? translate(validation.fields) : {};
  const lineErrors = showErrors ? translate(validation.lines) : {};

  function update(changes) {
    setForm((current) => ({ ...current, ...changes }));
    setNotice('');
  }

  /** Another shipping method has other ports. */
  function changeFreight(freight) {
    update({
      freight,
      port_of_loading: defaultPort(config.ports, freight, 'loading'),
      port_of_discharge: defaultPort(config.ports, freight, 'discharge'),
    });
  }

  /** Run one action, showing what the server says when it refuses. */
  async function run(name, action) {
    setServerErrors([]);
    setNotice('');
    setBusy(name);
    try {
      await action();
    } catch (failure) {
      setServerErrors(serverMessages(failure, d('failed')));
    } finally {
      setBusy('');
    }
  }

  /** `action` only for a form without mistakes; otherwise show them. */
  function whenValid(name, action) {
    setShowErrors(true);
    if (validation.ok) run(name, action);
  }

  async function store() {
    const saved = await saveOffer(toOfferBody(form), offer?.id);
    setOffer(saved);
    // The server may have linked it to the account with this e-mail address.
    setForm((current) => ({ ...current, customer: saved.customer ?? null }));
    return saved;
  }

  const save = () =>
    whenValid('save', async () => {
      const saved = await store();
      setNotice(d('saved', { number: saved.number }));
      if (!id) navigate(`/dashboard/offers/${saved.id}`, { replace: true });
    });

  const preview = () =>
    whenValid('preview', async () => {
      const answer = await previewOffer(toOfferBody(form), offer?.id);
      setPdfUrl(URL.createObjectURL(pdfBlobFromBase64(answer.pdf)));
    });

  const send = () => {
    setConfirm(null);
    whenValid('send', async () => {
      // Saved first, so what is sent is what is on the screen.
      const saved = await store();
      const result = await sendOffer(saved.id);
      setOffer(result);
      setForm(formFromOffer(result));
      if (result.state === 'draft') {
        setServerErrors([d('sendFailed', { reason: result.send_error })]);
      } else {
        setNotice(d('sentNotice', { number: result.number, email: result.email }));
      }
      if (!id) navigate(`/dashboard/offers/${result.id}`, { replace: true });
    });
  };

  const remove = () => {
    setConfirm(null);
    run('delete', async () => {
      await deleteOffer(offer.id);
      navigate('/dashboard/offers');
    });
  };

  const copy = () =>
    run('copy', async () => {
      const copied = await copyOffer(offer.id);
      navigate(`/dashboard/offers/${copied.id}`);
    });

  /** Put the saved offer on a customer's profile page, or take it off. */
  const link = (customerId) =>
    run('link', async () => {
      const result = await linkOffer(offer.id, customerId);
      setOffer(result);
      update({ customer: result.customer });
    });

  /** A text box bound to one field of the form. */
  const input = (name, label, props = {}) => (
    <Field label={label} error={errors[name]} className="col-md-6">
      {(field) => (
        <input
          {...field}
          value={form[name]}
          disabled={disabled}
          onChange={(event) => update({ [name]: event.target.value })}
          {...props}
        />
      )}
    </Field>
  );

  const portSelect = (name, label, direction) => (
    <Field label={label} className="col-md-6">
      {(field) => {
        const options = portsFor(config.ports, form.freight, direction).map((port) => port.name);
        // A saved port that has since been removed is still shown.
        if (form[name] && !options.includes(form[name])) options.push(form[name]);
        return (
          <select
            {...field}
            className="form-select"
            value={form[name]}
            disabled={disabled}
            onChange={(event) => update({ [name]: event.target.value })}
          >
            <option value="">—</option>
            {options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        );
      }}
    </Field>
  );

  const state = offer?.state ?? 'draft';
  // The days the price counts. A draft: the picked ones, else from today for
  // the standard length. Sent: what it was sent with.
  const picked = state === 'draft' ? form : offer;
  const firstDay = picked.valid_from ?? (state === 'draft' ? null : offer.offer_date);
  const validFrom = firstDay ? localDay(firstDay) : new Date();
  const validTo = picked.valid_until
    ? localDay(picked.valid_until)
    : addDays(validFrom, validDays);
  const chosen = state === 'draft' && Boolean(form.valid_from || form.valid_until);
  let validity;
  if (state !== 'draft') {
    validity = d(state === 'expired' ? 'validExpired' : 'validSent', {
      date: formatDate(validTo),
    });
  } else if (chosen) {
    validity = d('validChosen', { from: formatDate(validFrom), date: formatDate(validTo) });
  } else {
    validity = d('validDraft', { days: validDays, date: formatDate(validTo) });
  }

  return (
    <BootstrapScope>
      <div className="container-fluid px-0">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          <div>
            <h1 className="h3 mb-0">{offer ? d('titleSaved', { number: offer.number }) : d('titleNew')}</h1>
            <span className="badge text-bg-secondary">{d(`state.${state}`)}</span>
          </div>
          <Link to="/dashboard/offers" className="btn btn-outline-secondary">
            {d('back')}
          </Link>
        </div>

        <div className={`alert ${state === 'expired' ? 'alert-warning' : 'alert-info'}`} role="status">
          {validity}
        </div>
        {!editable && <div className="alert alert-secondary">{d('readOnly')}</div>}
        {offer?.send_error && state === 'draft' && serverErrors.length === 0 && (
          <div className="alert alert-warning">{d('sendFailed', { reason: offer.send_error })}</div>
        )}
        {notice && (
          <div className="alert alert-success" role="status">
            {notice}
          </div>
        )}
        {serverErrors.length > 0 && (
          <div className="alert alert-danger" role="alert">
            <ul className="mb-0 ps-3">
              {serverErrors.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        )}
        {showErrors && !validation.ok && (
          <div className="alert alert-danger" role="alert">
            <p className="fw-semibold mb-1">{d('checkForm')}</p>
            <ul className="mb-0 ps-3">
              {validation.list.map((key) => (
                <li key={key}>{message(key)}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="row g-4">
          <div className={pdfUrl ? 'col-xl-7' : `col-12 ${styles.main}`}>
            <form onSubmit={(event) => event.preventDefault()} noValidate aria-label={d('formLabel')}>

              <section aria-labelledby="offer-who" className={cards.card}>
                <h2 id="offer-who" className={cards.title}>
                  <Step number={1} />
                  {d('who')}
                </h2>
                {editable && (
                  <fieldset className={styles.segmented} disabled={Boolean(busy)}>
                    <legend className="visually-hidden">{d('recipientHow')}</legend>
                    {['type', 'choose'].map((mode) => (
                      <label key={mode} className={styles.segment}>
                        <input
                          type="radio"
                          name="offer-recipient"
                          checked={(mode === 'choose') === choosing}
                          disabled={mode === 'choose' && !canChoose}
                          onChange={() => setRecipient(mode)}
                        />
                        <span>{d(mode === 'type' ? 'recipientType' : 'recipientChoose')}</span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {choosing && (
                  <SearchSelect
                    label={d('findCustomer')}
                    placeholder={d('findCustomerHint')}
                    search={searchCustomers}
                    renderRow={(row) => (
                      <>
                        <strong>{row.name || row.username}</strong> · {row.email}
                      </>
                    )}
                    onPick={(customer) => update(recipientFromCustomer(customer))}
                    disabled={disabled}
                  />
                )}
                <div className="row">
                  <Field
                    label={d('name')}
                    error={errors.customer_name}
                    hint={nameLocked ? d('nameAdminOnly') : undefined}
                    className="col-md-6"
                  >
                    {(field) => (
                      <input
                        {...field}
                        value={form.customer_name}
                        maxLength={300}
                        // A name is not a spelling mistake.
                        spellCheck={false}
                        // Chosen from the list: shown here to check.
                        readOnly={choosing}
                        disabled={disabled || nameLocked}
                        onChange={(event) => update({ customer_name: event.target.value })}
                      />
                    )}
                  </Field>
                  {input('email', d('email'), {
                    type: 'email',
                    readOnly: choosing,
                    // Another address is no longer the chosen account's.
                    onChange: (event) => update({ email: event.target.value, customer: null }),
                  })}
                  <Field label={d('address')} className="col-md-6">
                    {(field) => (
                      <textarea
                        {...field}
                        rows={3}
                        value={form.customer_address}
                        maxLength={1000}
                        disabled={disabled}
                        onChange={(event) => update({ customer_address: event.target.value })}
                      />
                    )}
                  </Field>
                  <Field label={d('language')} className="col-md-6">
                    {(field) => (
                      <select
                        {...field}
                        className="form-select"
                        value={form.language}
                        disabled={disabled}
                        onChange={(event) => update({ language: event.target.value })}
                      >
                        {LANGUAGES.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                </div>
                <RequestMessages
                  email={form.email}
                  answering={form.quote}
                  onAnswer={
                    disabled || offer?.quote
                      ? undefined
                      : (quote) =>
                          update({
                            quote: quote.id,
                            // Only an admin may keep another name than the
                            // request's (the server's rule).
                            ...(canRename ? {} : { customer_name: quote.full_name }),
                          })
                  }
                />
                <ProfileLink
                  offer={offer}
                  chosen={form.customer}
                  // While it can still be chosen above, only say where it goes.
                  canLink={Boolean(offer) && !canChoose}
                  busy={Boolean(busy)}
                  search={searchCustomers}
                  onLink={link}
                />
              </section>

              <section aria-labelledby="offer-shipment" className={cards.card}>
                <h2 id="offer-shipment" className={cards.title}>
                  <Step number={2} />
                  {d('shipment')}
                </h2>
                <div className="row">
                  <Field label={d('freight')} className="col-md-6">
                    {(field) => (
                      <select
                        {...field}
                        className="form-select"
                        value={form.freight}
                        disabled={disabled}
                        onChange={(event) => changeFreight(event.target.value)}
                      >
                        <option value="sea">{d('sea')}</option>
                        <option value="air">{d('air')}</option>
                      </select>
                    )}
                  </Field>
                  {input('goods_description', d('goods'), { maxLength: 300 })}
                  {portSelect('port_of_loading', d('loading_port'), 'loading')}
                  {portSelect('port_of_discharge', d('discharge_port'), 'discharge')}
                  {input('pieces', d('pieces'), { inputMode: 'numeric' })}
                  {input('weight_kg', d('weight'), { inputMode: 'decimal' })}
                  {input('volume_m3', d('volume'), { inputMode: 'decimal' })}
                </div>
                <ValidityCalendar
                  from={validFrom}
                  to={validTo}
                  chosen={chosen}
                  standardDays={validDays}
                  onChange={disabled ? undefined : update}
                />
              </section>

              <div className={cards.card}>
                <ChargesSection
                  form={form}
                  update={update}
                  errors={errors}
                  lineErrors={lineErrors}
                  disabled={disabled}
                  config={config}
                  computed={computed}
                  title={
                    <>
                      <Step number={3} />
                      {d('charges')}
                    </>
                  }
                />
              </div>
              <div className={cards.card}>
                <SummarySection
                  form={form}
                  update={update}
                  disabled={disabled}
                  config={{ ...config, settings }}
                  computed={computed}
                  serverCheck={null}
                  title={
                    <>
                      <Step number={4} />
                      {d('summary')}
                    </>
                  }
                  dueLabel={d('total')}
                />
              </div>

              <div className={cards.actions}>
                {editable ? (
                  <>
                    <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={save}>
                      {d('save')}
                    </button>
                    <button type="button" className="btn btn-outline-primary" disabled={Boolean(busy)} onClick={preview}>
                      {d('preview')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-success"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setShowErrors(true);
                        if (validation.ok) setConfirm('send');
                      }}
                    >
                      {busy === 'send' ? d('sending') : d('send')}
                    </button>
                    {offer && (
                      <button
                        type="button"
                        className="btn btn-outline-danger ms-auto"
                        disabled={Boolean(busy)}
                        onClick={() => setConfirm('delete')}
                      >
                        {d('delete')}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <a className="btn btn-primary" href={offerPdfUrl(offer.id)} download>
                      {d('download')}
                    </a>
                    <button type="button" className="btn btn-outline-primary" disabled={Boolean(busy)} onClick={copy}>
                      {d('copy')}
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>

          {pdfUrl && (
            <div className="col-xl-5">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <h2 className="h6 mb-0">{d('previewTitle')}</h2>
                <div className="d-flex gap-2">
                  <a className="btn btn-sm btn-outline-secondary" href={pdfUrl} download={`${offer?.number ?? 'offer'}.pdf`}>
                    {d('download')}
                  </a>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPdfUrl('')}>
                    {d('close')}
                  </button>
                </div>
              </div>
              <iframe title={d('previewTitle')} src={pdfUrl} className="w-100 border rounded" style={{ height: '80vh' }} />
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirm === 'send'}
        title={d('sendTitle')}
        confirmLabel={d('send')}
        onConfirm={send}
        onCancel={() => setConfirm(null)}
      >
        {d('sendBody', { email: form.email.trim(), date: formatDate(validTo) })}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'delete'}
        title={d('deleteTitle', { number: offer?.number })}
        confirmLabel={d('delete')}
        danger
        onConfirm={remove}
        onCancel={() => setConfirm(null)}
      >
        {d('deleteBody')}
      </ConfirmDialog>
    </BootstrapScope>
  );
}
