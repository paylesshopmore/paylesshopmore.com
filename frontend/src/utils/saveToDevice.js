// src/utils/saveToDevice.js
//
// Keeping a copy of a photo on the phone, tablet or computer.
//
// A web page may not write into the camera roll by itself, and browsers differ:
//   - Android: a normal download works and needs no tap, so a new photo is
//     saved automatically (it lands in Downloads).
//   - iPhone and iPad: Safari will not download by itself. The "Save to
//     Device" button opens the share sheet, where "Save Image" puts the photo
//     in the Photos app.
//   - Desktop: the photo was picked from the computer, so it is already there.
//     The button downloads a copy when one is wanted.

export function isAppleMobile() {
  const { userAgent = '', platform = '', maxTouchPoints = 0 } = window.navigator;
  // An iPad on iPadOS 13+ says it is a Mac; a Mac has no touch screen.
  return /iPad|iPhone|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

/** Whether a freshly taken photo can be saved without asking for a tap. */
export function savesAutomatically() {
  return /Android/i.test(window.navigator.userAgent || '');
}

export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Not at once: some browsers start the download a moment after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** What the "Save to Device" button does. Must be called from the tap. */
export async function saveToDevice(file) {
  const share = { files: [file] };
  if (isAppleMobile() && window.navigator.canShare?.(share)) {
    try {
      await window.navigator.share(share);
      return;
    } catch (error) {
      // They closed the share sheet: that was their choice, not a failure.
      if (error?.name === 'AbortError') return;
    }
  }
  downloadFile(file);
}
