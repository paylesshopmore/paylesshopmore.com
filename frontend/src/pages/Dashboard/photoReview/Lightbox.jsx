// src/pages/Dashboard/photoReview/Lightbox.jsx
//
// A large preview of one photo, with zoom. Opens when a thumbnail is clicked.
//
//   Escape         closes it (focus goes back to the thumbnail that opened it)
//   + / - / 0      zoom in, zoom out, fit to screen   (the buttons do the same)
//   Left / Right   the previous / next photo of this package
//   Tab            stays inside the preview while it is open
//
// While zoomed in, the picture can be scrolled to see the part you want.

import { useEffect, useRef, useState } from 'react';
import StoredPhoto from '../../../components/StoredPhoto/StoredPhoto';
import css from './PhotoReview.module.css';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const STEP = 0.5;

/** @param {{ photos: {id:number, src:string, alt:string}[], index:number,
 *            onIndex:(n:number)=>void, onClose:()=>void, d:Function }} props */
export default function Lightbox({ photos, index, onIndex, onClose, d }) {
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const dialogRef = useRef(null);
  const photo = photos[index];

  // Remember what had focus, move focus in, and give it back on close.
  useEffect(() => {
    const opener = document.activeElement;
    dialogRef.current?.querySelector('button')?.focus();
    return () => opener?.focus?.();
  }, []);

  function go(next) {
    if (next < 0 || next >= photos.length) return;
    setZoom(MIN_ZOOM);
    onIndex(next);
  }
  const zoomBy = (amount) => setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z + amount)));

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'ArrowLeft') go(index - 1);
    else if (event.key === 'ArrowRight') go(index + 1);
    else if (event.key === '+' || event.key === '=') zoomBy(STEP);
    else if (event.key === '-') zoomBy(-STEP);
    else if (event.key === '0') setZoom(MIN_ZOOM);
    else if (event.key === 'Tab') {
      // Keep Tab inside the dialog.
      const items = [...dialogRef.current.querySelectorAll('button:not([disabled])')];
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  const zoomed = zoom > MIN_ZOOM;

  return (
    // The backdrop closes the preview when it is clicked; the dialog itself does not.
    <div className={css.backdrop} onClick={onClose} role="presentation">
      <div
        ref={dialogRef}
        className={css.lightbox}
        role="dialog"
        aria-modal="true"
        aria-label={d('preview.title')}
        onKeyDown={onKeyDown}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={css.lightboxBar}>
          <span className={css.lightboxCaption}>{photo.alt}</span>
          <span className={css.lightboxTools}>
            <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label={d('preview.previous')}>
              ‹
            </button>
            <button
              type="button"
              onClick={() => go(index + 1)}
              disabled={index === photos.length - 1}
              aria-label={d('preview.next')}
            >
              ›
            </button>
            <button type="button" onClick={() => zoomBy(-STEP)} disabled={zoom <= MIN_ZOOM} aria-label={d('preview.zoomOut')}>
              −
            </button>
            <span className={css.zoomLevel} aria-live="polite">
              {d('preview.zoom', { percent: Math.round(zoom * 100) })}
            </span>
            <button type="button" onClick={() => zoomBy(STEP)} disabled={zoom >= MAX_ZOOM} aria-label={d('preview.zoomIn')}>
              +
            </button>
            <button type="button" onClick={() => setZoom(MIN_ZOOM)} disabled={!zoomed}>
              {d('preview.zoomReset')}
            </button>
            <button type="button" onClick={onClose} aria-label={d('preview.close')}>
              ✕
            </button>
          </span>
        </div>
        <div className={css.stage}>
          <StoredPhoto
            key={photo.id}
            src={photo.src}
            alt={photo.alt}
            loading="eager"
            className={css.stageImage}
            style={zoomed ? { width: `${zoom * 100}%`, maxWidth: 'none', maxHeight: 'none' } : undefined}
          />
        </div>
      </div>
    </div>
  );
}
