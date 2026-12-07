// src/pages/Warehouse/PackagePhotos.jsx
//
// "Photos for the customer" on the warehouse package page and on an intake
// sheet. Not for damage - that has its own report, which stays inside the
// company.
//
// "Take photo" opens the camera on a phone or tablet (a file picker on a
// computer). A photo is uploaded as soon as it is taken, under the package or
// intake number of the page, so there is nothing to type.
//
// NOTHING GOES TO THE CUSTOMER FROM HERE. An admin or warehouse manager checks
// and sends the photos (Dashboard -> Package Photo Review). Each photo shows
// where it stands; a rejected one says why, so a new one can be taken.
//
// A copy stays on the device: saved by itself where the browser allows it, and
// with "Save to Device" everywhere (utils/saveToDevice.js).
//
// At most MAX_PHOTOS (rejected ones not counted), JPEG, PNG or WebP, 10 MB
// each - the same limits the server checks (warehouse/operations.py).

import { useEffect, useRef, useState } from 'react';
import { apiUrl } from '../../api/client';
import StoredPhoto from '../../components/StoredPhoto/StoredPhoto';
import {
  deletePackagePhoto,
  deleteSheetPhoto,
  errorMessage,
  fieldError,
  listPackagePhotos,
  listSheetPhotos,
  uploadPackagePhotos,
  uploadSheetPhotos,
} from '../../api/warehouse';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import { downloadFile, saveToDevice, savesAutomatically } from '../../utils/saveToDevice';
import { Message } from './opsUi';
import styles from './Ops.module.css';

const MAX_PHOTOS = 10;
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/webp';
const EXTENSIONS = { 'image/png': 'png', 'image/webp': 'webp' };
const T = 'dashboard.flow.photos.';

/** A copy of the file under a name that says which package it shows. */
function named(blob, label, number) {
  const extension = EXTENSIONS[blob.type] ?? 'jpg';
  return new File([blob], `${label || 'package'}-photo-${number}.${extension}`, { type: blob.type });
}

/**
 * Give `shipmentId` (the package page) or `sheetId` (an intake sheet).
 * `label` is the tracking or intake number, used to name saved copies.
 *
 * @param {{ shipmentId?: number, sheetId?: number, label?: string, onChanged?: () => void }} props
 */
export default function PackagePhotos({ shipmentId, sheetId, label, onChanged }) {
  const { t } = useLanguage();
  const fileInput = useRef(null);
  // The files taken on this page, by photo id: saving one of these needs no
  // download first (and iPhones only share straight from the tap).
  const taken = useRef(new Map());
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [hidden, setHidden] = useState(false);

  const onSheet = sheetId != null;
  const id = onSheet ? sheetId : shipmentId;

  useEffect(() => {
    let live = true;
    (onSheet ? listSheetPhotos : listPackagePhotos)(id)
      .then((rows) => {
        if (live) setPhotos(rows);
      })
      .catch((error) => {
        if (!live) return;
        // Switched off for this account or device: leave the whole card out.
        if (error?.status === 403) setHidden(true);
        else setMessage({ tone: 'error', text: t(`${T}loadError`) });
      });
    return () => {
      live = false;
    };
    // `t` is left out on purpose: a language switch must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, onSheet]);

  const counted = photos.filter((photo) => photo.status !== 'rejected').length;

  async function add(files) {
    const chosen = [...files];
    if (!chosen.length) return;
    const tooBig = chosen.find((file) => file.size > MAX_BYTES);
    if (tooBig) {
      setMessage({ tone: 'error', text: fill(t(`${T}tooBig`), { name: tooBig.name }) });
      return;
    }
    if (counted + chosen.length > MAX_PHOTOS) {
      setMessage({ tone: 'error', text: fill(t(`${T}tooMany`), { max: MAX_PHOTOS }) });
      return;
    }

    // First the copy on the device, so it exists even if the upload fails.
    const autoSave = savesAutomatically();
    if (autoSave) {
      chosen.forEach((file, index) => downloadFile(named(file, label, photos.length + index + 1)));
    }

    setBusy(true);
    setMessage(null);
    try {
      const rows = await (onSheet ? uploadSheetPhotos : uploadPackagePhotos)(id, chosen);
      const known = new Set(photos.map((photo) => photo.id));
      rows.filter((row) => !known.has(row.id)).forEach((row, index) => taken.current.set(row.id, chosen[index]));
      setPhotos(rows);
      setMessage({ tone: 'success', text: t(`${T}${autoSave ? 'savedCopy' : 'saved'}`) });
      onChanged?.();
    } catch (error) {
      setMessage({
        tone: 'error',
        text: fieldError(error, 'photos') || errorMessage(error, t(`${T}saveError`), t),
      });
    } finally {
      setBusy(false);
    }
  }

  async function keep(photo, number) {
    try {
      let file = taken.current.get(photo.id);
      if (!file) {
        const response = await fetch(apiUrl(photo.url), { credentials: 'include' });
        if (!response.ok) throw new Error('not available');
        file = await response.blob();
      }
      await saveToDevice(named(file, label, number));
    } catch {
      setMessage({ tone: 'error', text: t(`${T}saveToDeviceFailed`) });
    }
  }

  async function remove(photo) {
    setBusy(true);
    setMessage(null);
    try {
      await (onSheet ? deleteSheetPhoto : deletePackagePhoto)(id, photo.id);
      setPhotos((list) => list.filter((item) => item.id !== photo.id));
      onChanged?.();
    } catch (error) {
      setMessage({ tone: 'error', text: errorMessage(error, t(`${T}saveError`), t) });
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;

  const heading = `package-photos-heading-${onSheet ? 'sheet' : 'shipment'}`;

  return (
    <section className={styles.card} aria-labelledby={heading}>
      <h2 id={heading} className={styles.cardTitle}>
        {t(`${T}title`)}
      </h2>
      <p className={styles.pageLead}>{t(`${T}lead`)}</p>

      <Message tone={message?.tone}>{message?.text}</Message>

      {photos.length > 0 && (
        <div className={styles.photos}>
          {photos.map((photo, index) => (
            <span key={photo.id} className={styles.photoPick}>
              <a href={apiUrl(photo.url)} target="_blank" rel="noopener noreferrer">
                {/* A grey "no longer available" tile when the file is gone. */}
                <StoredPhoto
                  src={apiUrl(photo.url)}
                  alt={fill(t(`${T}photo`), { number: index + 1 })}
                  className={styles.photo}
                />
              </a>
              {photo.status && (
                <span className={styles.photoStatus}>
                  {t(`${T}status.${photo.status}`)}
                  {photo.status === 'rejected' && photo.rejection_reason && ` (${photo.rejection_reason})`}
                </span>
              )}
              <button
                type="button"
                className={styles.photoSave}
                aria-label={fill(t(`${T}saveToDeviceLabel`), { number: index + 1 })}
                onClick={() => keep(photo, index + 1)}
              >
                {t(`${T}saveToDevice`)}
              </button>
              {/* An approved or sent photo has been signed for; it stays. */}
              {photo.status !== 'approved' && photo.status !== 'sent' && (
                <button
                  type="button"
                  className={styles.photoRemove}
                  disabled={busy}
                  aria-label={fill(t(`${T}remove`), { number: index + 1 })}
                  onClick={() => remove(photo)}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        // Opens the rear camera straight away on tablets and phones.
        capture="environment"
        multiple
        className={styles.fileInput}
        aria-label={t(`${T}take`)}
        onChange={(event) => {
          add(event.target.files);
          event.target.value = '';
        }}
      />

      <div className={`${styles.buttonRow} ${styles.gapTop}`}>
        <button
          type="button"
          className={styles.primary}
          disabled={busy || counted >= MAX_PHOTOS}
          onClick={() => fileInput.current?.click()}
        >
          {busy
            ? t('dashboard.flow.common.saving')
            : counted
              ? fill(t(`${T}takeMore`), { count: counted, max: MAX_PHOTOS })
              : t(`${T}take`)}
        </button>
      </div>
    </section>
  );
}
