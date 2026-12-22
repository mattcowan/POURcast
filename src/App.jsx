import { useCallback, useEffect, useMemo, useState, lazy, Suspense } from 'react';
import { HashRouter, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useQuiz } from './hooks/useQuiz';
import { useMissedBank } from './hooks/useMissedBank';
import { useFlaggedBank } from './hooks/useFlaggedBank';
import AccessibilityProvider from './components/common/AccessibilityProvider';
import AppShell from './components/layout/AppShell';
import BankGate from './components/common/BankGate';
import Dashboard from './components/dashboard/Dashboard';
import QuizView from './components/quiz/QuizView';
import SuccessScreen from './components/success/SuccessScreen';

// Only the domain metadata ships in the main bundle. The question banks load
// on demand: each route that needs questions wraps its page in BankGate.
import {
  DOMAIN_META,
  DOMAIN_META_BY_COURSE,
  ALL_DOMAIN_IDS,
  getCourseDomainIds,
  isDomainId,
} from './data/questions/domainMeta';
import { getLoadedCourse, preloadCourse } from './data/questions/loadBanks';
import { buildReviewDomain } from './utils/reviewDomain';
import { getLocalDateString, getYesterdayDateString } from './utils/localDate';
import { markChunkLoadError } from './utils/chunkLoad';

// A chunk that fails to load is marked, so RouteErrorBoundary shows "could not
// load" with Reload, not the damaged-data screen with Reset.
const KnowledgeHome = lazy(() => markChunkLoadError(import('./components/knowledge/KnowledgeHome')));
const TopicPage = lazy(() => markChunkLoadError(import('./components/knowledge/TopicPage')));
const FlaggedQuestionsPage = lazy(() => markChunkLoadError(import('./components/flagged/FlaggedQuestionsPage')));
const ActivityPage = lazy(() => markChunkLoadError(import('./components/activity/ActivityPage')));
const PracticeLayout = lazy(() => markChunkLoadError(import('./components/practice/PracticeLayout')));

const REVIEW_ROUTE_ID = /^review-(cpacc|was)$/;

/** The course stored by the dashboard's course tabs (same key and format as useLocalStorage). */
function readStoredCourse() {
  try {
    return JSON.parse(window.localStorage.getItem('pourcast-course')) || 'cpacc';
  } catch {
    return 'cpacc';
  }
}

/**
 * /quiz/:domainId — a domain quiz needs that domain's bank; a missed-questions
 * review (`review-<course>`) needs the course's banks, to rebuild the review
 * when the quiz was not started from the dashboard (a reload on the route).
 * An unknown id loads nothing and QuizView shows its own loading text, as
 * before.
 */
function QuizRoute({ quiz, missedBank, ...quizViewProps }) {
  const { domainId } = useParams();
  const reviewCourse = REVIEW_ROUTE_ID.exec(domainId)?.[1];
  let domainIds = [];
  if (reviewCourse) domainIds = getCourseDomainIds(reviewCourse);
  else if (isDomainId(domainId)) domainIds = [domainId];

  return (
    <BankGate domainIds={domainIds}>
      {(domains) =>
        reviewCourse ? (
          <ReviewQuiz
            key={domainId}
            courseId={reviewCourse}
            courseDomains={domains}
            quiz={quiz}
            missedBank={missedBank}
            {...quizViewProps}
          />
        ) : (
          <QuizView quiz={quiz} domains={domains} missedBank={missedBank} {...quizViewProps} />
        )
      }
    </BankGate>
  );
}

/**
 * The review quiz route once the course's banks are loaded. What to do is
 * decided once, at mount, from the state the route was entered with: the
 * missed bank changes when the review finishes, and the retry buttons on
 * the results page start a quiz before they navigate here, so reacting to
 * later changes would restart or redirect a running quiz.
 */
function ReviewQuiz({ courseId, courseDomains, quiz, missedBank, ...quizViewProps }) {
  const [entry] = useState(() => {
    const reviewDomain = buildReviewDomain(courseId, missedBank.getMissedIds(courseId), courseDomains);
    // Same test QuizView uses to decide whether to (re)start the quiz.
    const needsStart = quiz.domain?.id !== reviewDomain.id || quiz.isComplete;
    return { domains: [reviewDomain], nothingToReview: needsStart && reviewDomain.questions.length === 0 };
  });

  if (entry.nothingToReview) return <Navigate to="/" replace />;
  return <QuizView quiz={quiz} domains={entry.domains} missedBank={missedBank} {...quizViewProps} />;
}

/** /flagged/:courseId needs the course's banks to show the flagged questions. */
function FlaggedRoute(props) {
  const { courseId } = useParams();
  return (
    <BankGate domainIds={getCourseDomainIds(courseId)}>
      {(domains) => <FlaggedQuestionsPage {...props} domains={domains} />}
    </BankGate>
  );
}

/**
 * /practice/* needs every bank: usePracticeTest resolves and grades saved
 * sessions of both courses when it mounts (crash recovery), so it must not
 * mount before the questions are there.
 */
function PracticeRoute(props) {
  return (
    <BankGate domainIds={ALL_DOMAIN_IDS}>
      {(domains) => <PracticeWithBanks {...props} allDomains={domains} />}
    </BankGate>
  );
}

function PracticeWithBanks({ allDomains, ...props }) {
  const domainsByCourse = useMemo(() => ({
    cpacc: allDomains.filter((d) => d.courseId === 'cpacc'),
    was: allDomains.filter((d) => d.courseId === 'was'),
  }), [allDomains]);
  return <PracticeLayout {...props} allDomains={allDomains} domainsByCourse={domainsByCourse} />;
}

const INITIAL_STATS = {
  version: 1,
  xp: 0,
  streak: 0,
  completedDomains: { cpacc: 0, was: 0 },
  domainStats: {},
  lastStudyDate: null,
};

export default function App() {
  const [stats, setStats] = useLocalStorage('pourcast-stats', INITIAL_STATS);
  const quiz = useQuiz();
  const missedBank = useMissedBank();
  const flaggedBank = useFlaggedBank();

  const updateStats = useCallback(
    (domainId, percentage, score) => {
      setStats((prev) => {
        const domainHistory = prev.domainStats?.[domainId]?.history || [];
        const newHistory = [...domainHistory, percentage].slice(-10);

        // Find which course this domain belongs to and track completion within that course
        const domain = DOMAIN_META.find((d) => d.id === domainId);
        const courseId = domain?.courseId || 'cpacc';
        const courseDomains = DOMAIN_META_BY_COURSE[courseId] || [];
        const domainIndex = courseDomains.findIndex((d) => d.id === domainId);
        let completedCount = prev.completedDomains?.[courseId] || 0;
        if (percentage >= 60 && domainIndex >= 0 && domainIndex >= completedCount) {
          completedCount = domainIndex + 1;
        }

        // Calculate XP from passed-in score
        const xpGained = score * 10;

        // Update streak (consecutive days only)
        const today = getLocalDateString();
        const yesterday = getYesterdayDateString();
        const isNewDay = prev.lastStudyDate !== today;
        let streak = prev.streak || 0;
        if (isNewDay) {
          streak = prev.lastStudyDate === yesterday ? streak + 1 : 1;
        }

        // Track recent lesson
        const recentLessons = [
          ...(prev.recentLessons || []),
          { domainId, courseId, percentage, date: today },
        ].slice(-10);

        return {
          ...prev,
          xp: (prev.xp || 0) + xpGained,
          streak,
          lastStudyDate: today,
          recentLessons,
          completedDomains: {
            ...prev.completedDomains,
            [courseId]: Math.max(completedCount, prev.completedDomains?.[courseId] || 0),
          },
          domainStats: {
            ...prev.domainStats,
            [domainId]: { history: newHistory },
          },
        };
      });
    },
    [setStats]
  );

  // Mock exams award XP and count toward the streak, but stay out of
  // domainStats/completedDomains/recentLessons (those are lesson-shaped).
  const recordPracticeCompletion = useCallback((courseId, score) => {
    setStats((prev) => {
      const today = getLocalDateString();
      const yesterday = getYesterdayDateString();
      const isNewDay = prev.lastStudyDate !== today;
      let streak = prev.streak || 0;
      if (isNewDay) {
        streak = prev.lastStudyDate === yesterday ? streak + 1 : 1;
      }
      return {
        ...prev,
        xp: (prev.xp || 0) + score * 10,
        streak,
        lastStudyDate: today,
      };
    });
  }, [setStats]);

  // Fetch the active course's banks once the browser is idle after the first
  // paint, so the quiz, flagged and review routes rarely show a loading state.
  useEffect(() => {
    preloadCourse(readStoredCourse());
  }, []);

  const startReview = useCallback((courseId) => {
    const missedIds = missedBank.getMissedIds(courseId);
    if (missedIds.length === 0) return false;
    const courseDomains = getLoadedCourse(courseId);
    if (!courseDomains) {
      // Banks still loading: the review route builds and starts the review
      // when they arrive. Clear the quiz so an earlier review (same route id)
      // starts fresh instead of resuming.
      quiz.resetQuiz();
      return true;
    }
    const reviewDomain = buildReviewDomain(courseId, missedIds, courseDomains);
    if (reviewDomain.questions.length === 0) return false;
    quiz.startQuiz(reviewDomain, null, true);
    return true;
  }, [missedBank, quiz]);

  return (
    <AccessibilityProvider>
    <HashRouter>
      <AppShell stats={stats}>
        <Suspense
          fallback={
            <div className="flex items-center justify-center py-20">
              <p style={{ color: 'var(--text-muted)' }}>Loading...</p>
            </div>
          }
        >
          <Routes>
            <Route
              path="/"
              element={
                <Dashboard
                  cpaccDomains={DOMAIN_META_BY_COURSE.cpacc}
                  wasDomains={DOMAIN_META_BY_COURSE.was}
                  stats={stats}
                  missedBank={missedBank}
                  flaggedBank={flaggedBank}
                  onStartReview={startReview}
                />
              }
            />
            <Route
              path="/quiz/:domainId"
              element={
                <QuizRoute
                  quiz={quiz}
                  onUpdateStats={updateStats}
                  missedBank={missedBank}
                  flaggedBank={flaggedBank}
                />
              }
            />
            <Route
              path="/results"
              element={<SuccessScreen quiz={quiz} />}
            />
            <Route
              path="/practice/*"
              element={
                <PracticeRoute
                  onPracticeComplete={recordPracticeCompletion}
                  flaggedBank={flaggedBank}
                />
              }
            />
            <Route path="/learn" element={<KnowledgeHome />} />
            <Route path="/learn/:slug" element={<TopicPage />} />
            <Route
              path="/flagged/:courseId"
              element={
                <FlaggedRoute flaggedBank={flaggedBank} />
              }
            />
            <Route
              path="/activity"
              element={
                <ActivityPage
                  stats={stats}
                  allDomains={DOMAIN_META}
                />
              }
            />
          </Routes>
        </Suspense>
      </AppShell>
    </HashRouter>
    </AccessibilityProvider>
  );
}
