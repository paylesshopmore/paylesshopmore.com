// src/pages/Profile/bookingDocumentsTour.js
//
// The tour of a booking's pop-up under "My bookings": how to add the invoice
// to the right store. Shown by MyBookings.jsx with components/GuidedTour.
//
// The words are in translations.js under profile.bookings.tour.<id>, in every
// language. The targets are data-tour attributes: "booking-orders" and
// "booking-files" are set by components/AttachmentList/OrderList.jsx,
// "add-document" by OrderDocuments.jsx.
//
// Raise the number in the key when the tour changes enough that everyone
// should see it once more.

export const BOOKING_DOCUMENTS_TOUR_KEY = 'plsm-tour-booking-documents-v1';

const STEPS = [
  { id: 'intro' },
  { id: 'stores', target: '[data-tour="booking-orders"]' },
  { id: 'add', target: '[data-tour="add-document"]' },
  // Not on the page while the first store has no files: shown in the middle.
  { id: 'files', target: '[data-tour="booking-files"]' },
];

/** The steps in the page's language. @param {(key: string) => string} t */
export function bookingDocumentsSteps(t) {
  return STEPS.map(({ id, target }) => ({
    target,
    title: t(`profile.bookings.tour.${id}.title`),
    content: t(`profile.bookings.tour.${id}.text`),
  }));
}
