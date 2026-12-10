// src/pages/Dashboard/WarehouseSubmissions.jsx
//
// The admin dashboard's "Warehouse submissions" page: every intake the
// warehouse has submitted, and what is left to do with it. All of the page is
// submissions/SubmissionsBoard.jsx, which the worker dashboard shows too.
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/submissions
//   Who can open: admins and warehouse managers
//   Linked from:  the dashboard sidebar (People)

import SubmissionsBoard from './submissions/SubmissionsBoard';

export default function WarehouseSubmissions() {
  return <SubmissionsBoard />;
}
