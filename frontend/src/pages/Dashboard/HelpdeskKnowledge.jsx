// src/pages/Dashboard/HelpdeskKnowledge.jsx
//
// The "Knowledge base" tab: the facts the AI answers from and the extra
// questions on the public FAQ page. Each entry has a Dutch, English and
// Papiamentu question and answer, and two switches: for the AI, for the FAQ.

import { useCallback, useEffect, useState } from 'react';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import HelpDialog from '../../components/HelpDialog/HelpDialog';
import Loading from '../../components/Loading/Loading';
import { deleteKnowledge, listKnowledge, saveKnowledge } from '../../api/helpdesk';
import { Banner, Empty, StatusBadge } from './ui';
import styles from './Dashboard.module.css';
import { usePageText } from './usePageText';

const LANGUAGES = ['nl', 'en', 'pap'];
const EMPTY = {
  question_nl: '',
  answer_nl: '',
  question_en: '',
  answer_en: '',
  question_pap: '',
  answer_pap: '',
  use_for_ai: true,
  show_on_faq: false,
  position: 0,
};

/** The server's own explanation of a refused save, when it sent one. */
function reason(error) {
  return Object.values(error?.fields ?? {})
    .flat()
    .join(' ');
}

function EntryDialog({ entry, onSaved, onClose }) {
  const d = usePageText('helpdesk');
  const c = usePageText('common');
  const [form, setForm] = useState(entry);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);

  const set = (name, value) => setForm((current) => ({ ...current, [name]: value }));

  async function run(action) {
    setSaving(true);
    setError('');
    try {
      await action();
      onSaved();
    } catch (failure) {
      setError(`${d('saveFailed')} ${reason(failure)}`);
      setSaving(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    run(() => saveKnowledge({ ...form, position: Number(form.position) || 0 }));
  }

  return (
    <HelpDialog
      open
      wide
      onClose={onClose}
      title={d(entry.id ? 'editEntry' : 'newEntry')}
      closeLabel={c('close')}
      doneLabel={c('close')}
    >
      <form className={styles.helpdeskForm} onSubmit={submit}>
        <p className={styles.mutedCell}>{d('oneLanguage')}</p>
        {LANGUAGES.map((code) => {
          const language = d(`languages.${code}`);
          return (
            <div key={code} className={styles.helpdeskForm}>
              <label className={styles.officeField}>
                <span className={styles.officeLabel}>{d('question', { language })}</span>
                <input
                  className={styles.officeInput}
                  maxLength={200}
                  value={form[`question_${code}`]}
                  onChange={(event) => set(`question_${code}`, event.target.value)}
                />
              </label>
              <label className={styles.officeField}>
                <span className={styles.officeLabel}>{d('answer', { language })}</span>
                <textarea
                  className={styles.officeInput}
                  rows={3}
                  maxLength={2000}
                  value={form[`answer_${code}`]}
                  onChange={(event) => set(`answer_${code}`, event.target.value)}
                />
              </label>
            </div>
          );
        })}

        <label className={styles.helpdeskCheck}>
          <input
            type="checkbox"
            checked={form.use_for_ai}
            onChange={(event) => set('use_for_ai', event.target.checked)}
          />
          {d('useForAi')}
        </label>
        <label className={styles.helpdeskCheck}>
          <input
            type="checkbox"
            checked={form.show_on_faq}
            onChange={(event) => set('show_on_faq', event.target.checked)}
          />
          {d('showOnFaq')}
        </label>
        <label className={styles.officeField}>
          <span className={styles.officeLabel}>{d('position')}</span>
          <input
            className={styles.officeInput}
            type="number"
            min={0}
            max={9999}
            value={form.position}
            onChange={(event) => set('position', event.target.value)}
          />
        </label>

        <Banner tone="error">{error}</Banner>
        <span className={styles.bkActions}>
          <button type="submit" className={`${styles.bkAction} ${styles.bkActionDone}`} disabled={saving}>
            {d(saving ? 'saving' : 'save')}
          </button>
          {entry.id && (
            <button
              type="button"
              className={styles.deleteButton}
              disabled={saving}
              onClick={() => (confirming ? run(() => deleteKnowledge(entry.id)) : setConfirming(true))}
            >
              {d(confirming ? 'confirmDelete' : 'delete')}
            </button>
          )}
        </span>
      </form>
    </HelpDialog>
  );
}

export default function HelpdeskKnowledge({ canEdit }) {
  const d = usePageText('helpdesk');
  const [entries, setEntries] = useState(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(null);

  const load = useCallback(
    () =>
      listKnowledge().then(
        (rows) => {
          setEntries(rows);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [],
  );

  useEffect(() => {
    load();
  }, [load]);

  if (failed) return <ConnectionError inline onRetry={load} />;
  if (!entries) return <Loading inline />;

  // The first language that is filled in, English first.
  const title = (entry) => entry.question_en || entry.question_nl || entry.question_pap;
  const filled = (entry) => LANGUAGES.filter((code) => entry[`question_${code}`]).join(' · ').toUpperCase();

  return (
    <>
      <p className={styles.subtitle}>{d('knowledgeIntro')}</p>
      {canEdit ? (
        <p>
          <button type="button" className={styles.primaryButton} onClick={() => setEditing(EMPTY)}>
            {d('newEntry')}
          </button>
        </p>
      ) : (
        <Banner>{d('readOnly')}</Banner>
      )}

      {entries.length === 0 ? (
        <Empty>{d('noEntries')}</Empty>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{d('colEntry')}</th>
                <th scope="col">{d('colUsed')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <div className={styles.primaryCell}>{title(entry)}</div>
                    <div className={styles.excerpt}>{entry.answer_en || entry.answer_nl || entry.answer_pap}</div>
                    <div className={styles.mutedCell}>{filled(entry)}</div>
                    {canEdit && (
                      <button type="button" className={styles.linkButton} onClick={() => setEditing(entry)}>
                        {d('editEntry')}
                      </button>
                    )}
                  </td>
                  <td>
                    <span className={styles.sortChips}>
                      {entry.use_for_ai && <StatusBadge tone="progress">{d('ai')}</StatusBadge>}
                      {entry.show_on_faq && <StatusBadge tone="done">{d('faq')}</StatusBadge>}
                      {!entry.use_for_ai && !entry.show_on_faq && <StatusBadge>{d('off')}</StatusBadge>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <EntryDialog
          entry={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </>
  );
}
