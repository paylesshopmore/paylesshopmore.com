// src/pages/Warehouse/MySubmissions.jsx
//
// The worker dashboard's "My submissions": the intakes this worker submitted,
// their progress (needs review -> needs customer -> ready to send -> sent) and
// anything to correct. A manager or admin opening it here sees every
// submission, like the office dashboard. The data is scoped by the SERVER.
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /warehouse/submissions
//   Who can open: warehouse workers, managers, admins and office staff
//   Linked from:  the warehouse menu "My submissions"

import SubmissionsBoard from '../Dashboard/submissions/SubmissionsBoard';

export default function MySubmissions() {
  return <SubmissionsBoard mine />;
}
