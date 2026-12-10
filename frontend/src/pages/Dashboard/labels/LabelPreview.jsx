// src/pages/Dashboard/labels/LabelPreview.jsx
//
// The preview of package labels, and the print button. Shows exactly the
// labels it is given - one per piece (colli) - at the real size of the label
// stock, and prints exactly those: the browser's print dialog gets one page
// per label and no blank page after the last (labels.css).
//
// The labels come from the server (GET /staff/intake/<id>/labels/), built from
// the SAVED pieces. This component only draws them; it never changes a piece.
// Label text is Dutch on purpose: it is read on the warehouse floor and by the
// carrier, whatever language the dashboard is in.
//
// Printing on the Zebra ZD421: choose it in the print dialog; the page size is
// already the stock size, margins are zero.

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import './labels.css';

// A hair under the page height so rounding never pushes a label onto a
// second page, which would print a blank label.
const SAFETY_MM = 0.4;

/** One label, as it prints. */
export function Label({ label, stock }) {
  return (
    <div
      className="plsm-label"
      data-testid="package-label"
      style={{ width: `${stock.width_mm}mm`, height: `${stock.height_mm - SAFETY_MM}mm` }}
    >
      {/* Like the handwritten label: the name biggest, then the intake number
          with how many pieces there are, then the kind and size; the weight in
          a circle bottom right and the date bottom left. */}
      <div className="plsm-label-top">
        {label.customer_name ? (
          <div className="plsm-label-customer">{label.customer_name}</div>
        ) : (
          <div className="plsm-label-internal">{label.unassigned_text}</div>
        )}
        <div className="plsm-label-count" aria-label={`Colli ${label.number} van ${label.total}`}>
          {label.number}/{label.total}
        </div>
      </div>
      <div className="plsm-label-heading">{label.heading}</div>
      <div className="plsm-label-line">
        <span className="plsm-label-kind">{label.packaging}</span> {label.dimensions}
      </div>
      <div className="plsm-label-foot">
        <div className="plsm-label-date">{label.received_on}</div>
        <div className="plsm-label-weight">{label.weight}</div>
      </div>
    </div>
  );
}

/**
 * @param {{ labels: object[], stock: {width_mm:number,height_mm:number},
 *           title: string, printText: string, closeText: string,
 *           onClose: () => void }} props
 */
export default function LabelPreview({ labels, stock, title, printText, closeText, onClose }) {
  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function print() {
    document.body.classList.add('plsm-printing');
    const done = () => {
      document.body.classList.remove('plsm-printing');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  }

  return createPortal(
    <div className="plsm-label-dialog" role="dialog" aria-modal="true" aria-label={title}>
      {/* The page IS the label: stock size, no margin. */}
      <style>{`@page { size: ${stock.width_mm}mm ${stock.height_mm}mm; margin: 0; }`}</style>
      <div className="plsm-label-panel">
        <div className="plsm-label-bar">
          <strong>{title}</strong>
          <button type="button" onClick={print}>
            {printText}
          </button>
          <button type="button" onClick={onClose}>
            {closeText}
          </button>
        </div>
        <div className="plsm-label-scroll">
          {labels.map((label, i) => (
            <Label key={`${label.piece}-${label.number}-${i}`} label={label} stock={stock} />
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
