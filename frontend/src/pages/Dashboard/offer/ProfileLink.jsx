// src/pages/Dashboard/offer/ProfileLink.jsx
//
// Whether the customer can see the offer on the website ("My offers" on their
// profile page), and the buttons to change that for a saved offer. It is shown
// on the account the office chose, or else on the one account with the offer's
// e-mail address (the server links that when the offer is saved or sent).

import { SearchSelect } from '../invoice/ui';
import { usePageText } from '../usePageText';

/**
 * @param {object} props
 * @param {object|null} props.offer   the saved offer, once there is one
 * @param {number|null} props.chosen  the customer account chosen in the form
 * @param {boolean} props.canLink     show the buttons: a saved offer whose
 *                                    customer cannot be chosen in the form
 * @param {boolean} props.busy
 * @param {(text: string) => Promise<object[]>} props.search  finds customers
 * @param {(customerId: number|null) => void} props.onLink
 */
export default function ProfileLink({ offer, chosen, canLink, busy, search, onLink }) {
  const d = usePageText('offers');
  const sent = offer && offer.state !== 'draft';
  const linked = Boolean(chosen);
  // The saved offer knows the account's name; a newly chosen one has none yet.
  const name = offer?.customer && offer.customer === chosen ? offer.account_name : null;

  let message;
  if (sent) message = name ? d('webSent', { name }) : d('webSentNone');
  else if (!linked) message = d('webNone');
  else message = name ? d('webDraft', { name }) : d('webChosen');

  return (
    <div className={`alert ${linked ? 'alert-success' : 'alert-secondary'} py-2 small mb-0`}>
      <p className="mb-0" role="status">
        {message}
      </p>
      {canLink &&
        (linked ? (
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary mt-2"
            disabled={busy}
            onClick={() => onLink(null)}
          >
            {d('webUnlink')}
          </button>
        ) : (
          <div className="mt-2">
            <SearchSelect
              label={d('webLink')}
              placeholder={d('findCustomerHint')}
              // Opens on the account with the offer's own address.
              search={(text) => search(text || offer.email)}
              renderRow={(row) => (
                <>
                  <strong>{row.name || row.username}</strong> · {row.email}
                </>
              )}
              onPick={(customer) => onLink(customer.id)}
              disabled={busy}
            />
          </div>
        ))}
    </div>
  );
}
