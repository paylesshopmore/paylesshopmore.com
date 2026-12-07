// src/pages/Profile/MyPackagePhotos.jsx
//
// "Package Photos" on the profile page: the photos our warehouse sent to this
// customer, grouped per shipment (or per intake number while the goods are
// not on a shipment yet). Open one to see it big or download it.
//
// The server only ever returns photos an admin or manager SENT to the
// signed-in customer (backend warehouse/photo_review.py visible_to).

import { useEffect, useState } from 'react';
import { listMyPackagePhotos } from '../../api/warehouse';
import Loading from '../../components/Loading/Loading';
import PhotoGallery from '../../components/PhotoGallery/PhotoGallery';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './Profile.module.css';

export default function MyPackagePhotos() {
  const { t } = useLanguage();
  const p = (key, values) => fill(t(`profile.packagePhotos.${key}`), values);
  // null while loading, false when it failed.
  const [photos, setPhotos] = useState(null);

  useEffect(() => {
    let live = true;
    listMyPackagePhotos()
      .then((rows) => live && setPhotos(Array.isArray(rows) ? rows : []))
      .catch(() => live && setPhotos(false));
    return () => {
      live = false;
    };
  }, []);

  if (photos === null) return <Loading inline />;
  if (photos === false) return <p className={styles.dangerText}>{p('failed')}</p>;

  // Newest group first, because the list arrives newest first.
  const groups = new Map();
  for (const photo of photos) {
    const title = photo.tracking_number
      ? p('shipment', { number: photo.tracking_number })
      : p('intake', { number: photo.intake_number });
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(photo);
  }

  return (
    <>
      <p className={styles.dangerText}>{p('lead')}</p>
      {groups.size === 0 && <p className={styles.dangerText}>{p('empty')}</p>}
      {[...groups].map(([title, rows]) => (
        <PhotoGallery key={title} title={title} photos={rows} />
      ))}
    </>
  );
}
