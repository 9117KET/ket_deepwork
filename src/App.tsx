/**
 * App.tsx
 *
 * Root application shell. The planner is the app: `/` opens today, and the
 * routes that used to host the landing page, travel, finance and sharing now
 * redirect there so old bookmarks still land somewhere useful.
 */

import { lazy, Suspense } from "react";
import { Navigate, Routes, Route, useLocation } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PlannerPage } from "./pages/PlannerPage";
import { ReviewPage } from "./pages/ReviewPage";
import { CalendarSyncPage } from "./pages/CalendarSyncPage";
import { CalendarCallbackPage } from "./pages/CalendarCallbackPage";
import { RestorePage } from "./pages/RestorePage";
import { ChallengeListPage } from "./pages/ChallengeListPage";
import { ChallengeCreatePage } from "./pages/ChallengeCreatePage";
import { ChallengeDetailPage } from "./pages/ChallengeDetailPage";
import { ChallengeJoinPage } from "./pages/ChallengeJoinPage";
import { AdminChallengesPage } from "./pages/AdminChallengesPage";
import { ReminderOffPage } from "./pages/ReminderOffPage";
import { useAutoUpdate } from "./update/useAutoUpdate";

/** Read rarely, and long: its own chunk. */
const PrivacyPage = lazy(() => import("./pages/PrivacyPage").then((m) => ({ default: m.PrivacyPage })));
/** The journal is used by few and weighs a lot (recorder, outbox): its own chunk. */
const JournalPage = lazy(() => import("./pages/JournalPage"));
/** Dev only: the recorder over an in-memory outbox, for e2e. Compiled out of production. */
const RecorderHarness = import.meta.env.DEV ? lazy(() => import("./components/journal/RecorderHarness")) : null;

function App() {
  const location = useLocation();
  // A newer build that went live while this page was open is picked up without a hard refresh.
  useAutoUpdate();

  return (
    // Top-level safety net: a render throw anywhere below shows a recoverable
    // card instead of blanking the whole app. Auto-resets when the route changes.
    <ErrorBoundary resetKeys={[location.pathname]}>
      <Routes>
        <Route path="/" element={<PlannerPage />} />
        <Route path="/planner" element={<Navigate to="/" replace />} />
        <Route path="/review" element={<ReviewPage />} />
        <Route path="/planner/review" element={<Navigate to="/review" replace />} />
        <Route path="/calendar" element={<CalendarSyncPage />} />
        <Route path="/calendar/callback" element={<CalendarCallbackPage />} />
        <Route
          path="/privacy"
          element={
            <Suspense fallback={null}>
              <PrivacyPage />
            </Suspense>
          }
        />
        <Route path="/restore" element={<RestorePage />} />
        <Route path="/challenge" element={<ChallengeListPage />} />
        <Route path="/challenge/new" element={<ChallengeCreatePage />} />
        <Route path="/challenge/join" element={<ChallengeJoinPage />} />
        <Route path="/challenge/:id" element={<ChallengeDetailPage />} />
        <Route path="/admin/challenges" element={<AdminChallengesPage />} />
        <Route path="/reminders/off" element={<ReminderOffPage />} />
        <Route
          path="/journal"
          element={
            <Suspense fallback={null}>
              <JournalPage />
            </Suspense>
          }
        />
        {RecorderHarness && (
          <Route
            path="/dev/recorder"
            element={
              <Suspense fallback={null}>
                <RecorderHarness />
              </Suspense>
            }
          />
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}

export default App;
