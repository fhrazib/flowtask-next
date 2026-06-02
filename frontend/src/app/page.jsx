/**
 * page.jsx — Main page (App Router)
 * ===================================
 * Next.js Server Component by default.
 * The actual interactive layout is in DashboardClient (client component).
 *
 * WHY THIS SPLIT (important for your learning):
 * - page.jsx = Server Component → can fetch data server-side in future
 * - DashboardClient = Client Component → has useState, useEffect, Zustand
 * This pattern is the Next.js way. In React/Vite there's no distinction.
 */

import DashboardClient from './DashboardClient';

export default function Page() {
  return <DashboardClient />;
}
