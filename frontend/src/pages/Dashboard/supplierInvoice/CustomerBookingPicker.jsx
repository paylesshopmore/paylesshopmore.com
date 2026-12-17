// src/pages/Dashboard/supplierInvoice/CustomerBookingPicker.jsx
//
// "Which customer, and which of THEIR bookings?" Used by the upload form and
// by "Assign / move" on an invoice.
//
//   1. type part of a name or e-mail and choose the customer;
//   2. the bookings of THAT customer are loaded (never anybody else's) and one
//      is chosen, or "Unassigned" (no booking yet), and optionally one store.
//
// The server checks again that the booking belongs to the customer: this
// screen only makes the right choice the easy one.

import { useEffect, useState } from 'react';
import { getInvoiceCustomerBookings, searchInvoiceCustomers } from '../../../api/supplierInvoices';
import { usePageText } from '../usePageText';
import dash from '../Dashboard.module.css';
import styles from './SupplierInvoice.module.css';

/**
 * value: { customerId: '', bookingId: '', orderId: '' } (strings, '' = none)
 * onChange: (nextValue) => void
 */
export default function CustomerBookingPicker({ value, onChange, disabled = false }) {
  const d = usePageText('supplierInvoices');
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [failed, setFailed] = useState(false);

  // The customers matching what was typed (a short wait after the last key).
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      searchInvoiceCustomers(search.trim())
        .then((rows) => live && (setPeople(rows), setFailed(false)))
        .catch(() => live && setFailed(true));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [search]);

  // The bookings of the chosen customer.
  const { customerId } = value;
  useEffect(() => {
    if (!customerId) return undefined;
    let live = true;
    getInvoiceCustomerBookings(customerId)
      .then((rows) => live && (setBookings(rows), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [customerId]);

  const shownBookings = customerId ? bookings : [];
  const chosenBooking = shownBookings.find((booking) => String(booking.id) === String(value.bookingId));

  return (
    <div>
      <label className={styles.formLabel}>
        {d('findCustomer')}
        <input
          className={dash.docInput}
          type="search"
          value={search}
          disabled={disabled}
          placeholder={d('findCustomerHint')}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <label className={styles.formLabel}>
        {d('customerLabel')}
        <select
          className={dash.docInput}
          value={value.customerId}
          disabled={disabled}
          onChange={(event) => onChange({ customerId: event.target.value, bookingId: '', orderId: '' })}
        >
          <option value="">{d('noCustomer')}</option>
          {/* The customer chosen earlier stays in the list even when a new search no longer finds them. */}
          {customerId && !people.some((person) => String(person.id) === String(customerId)) && (
            <option value={customerId}>{`#${customerId}`}</option>
          )}
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name} ({person.email})
            </option>
          ))}
        </select>
      </label>
      <label className={styles.formLabel}>
        {d('bookingLabel')}
        <select
          className={dash.docInput}
          value={value.bookingId}
          disabled={disabled || !customerId}
          onChange={(event) => onChange({ ...value, bookingId: event.target.value, orderId: '' })}
        >
          <option value="">{d('unassigned')}</option>
          {shownBookings.map((booking) => (
            <option key={booking.id} value={booking.id}>
              {booking.shipping_number || `#${booking.id}`}
            </option>
          ))}
        </select>
      </label>
      {chosenBooking && chosenBooking.orders.length > 0 && (
        <label className={styles.formLabel}>
          {d('storeLabel')}
          <select
            className={dash.docInput}
            value={value.orderId}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, orderId: event.target.value })}
          >
            <option value="">{d('storeNone')}</option>
            {chosenBooking.orders.map((order) => (
              <option key={order.id} value={order.id}>
                {order.shop_name}
              </option>
            ))}
          </select>
        </label>
      )}
      {failed && <p className={dash.docIssue}>{d('pickerFailed')}</p>}
    </div>
  );
}
