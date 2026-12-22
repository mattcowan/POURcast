import { Component, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, Download, Home, RefreshCw, RotateCcw } from 'lucide-react';
import { useAnnounce } from '../../hooks/useAnnounce';
import { downloadJson } from '../../utils/exportCsv';
import { gatherExport, backupFilename } from '../../utils/dataTransfer';
import { isChunkLoadError } from '../../utils/chunkLoad';

const HEADING = 'This page cannot be shown';
const ANNOUNCEMENT =
  'This page cannot be shown. Saved data for this area may be damaged. You can go to the dashboard or reset the data.';
const LOAD_HEADING = 'This page could not load';
const LOAD_ANNOUNCEMENT = 'This page could not load. Check your connection, then reload the page.';

/**
 * Which saved data each route reads, so "Reset" clears only the failed area.
 * The first match wins. Routes that read nothing from storage have no entry,
 * and their recovery screen offers no reset.
 */
const AREAS = [
  {
    match: (p) => p.startsWith('/flagged/'),
    label: 'flagged questions and flag notes',
    keys: ['pourcast-flagged'],
  },
  {
    match: (p) => p === '/activity',
    label: 'quiz scores, XP, streak and activity log',
    keys: ['pourcast-stats'],
  },
  {
    match: (p) => p === '/practice' || p.startsWith('/practice/'),
    label: 'mock exam history, paused mock exams and timer setting',
    keys: ['pourcast-practice-history', 'pourcast-practice-session', 'pourcast-practice-prefs'],
  },
  {
    match: (p) => p === '/learn' || p.startsWith('/learn/'),
    label: 'Study Shelf bookmarks, reviewed topics and filters',
    keys: ['pourcast-bookmarks', 'pourcast-reviewed-topics', 'pourcast-knowledge-filters'],
  },
  {
    match: (p) => p === '/',
    label: 'quiz scores, XP, streak, missed questions, flagged questions and course choice',
    keys: ['pourcast-stats', 'pourcast-missed', 'pourcast-flagged', 'pourcast-course'],
  },
  {
    match: (p) => p.startsWith('/quiz/') || p === '/results',
    label: 'quiz scores, XP, streak, missed questions and flagged questions',
    keys: ['pourcast-stats', 'pourcast-missed', 'pourcast-flagged'],
  },
];

const BUTTON_CLASS =
  'inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-base font-medium border-2 no-underline hover-surface';

/**
 * Catches a render error in any route and shows a recovery screen in place of
 * the page, so the header, skip link and footer keep working. A route chunk
 * that could not load (marked by markChunkLoadError: offline, or an old tab
 * after a deploy) gets a "could not load" screen with Reload instead, because
 * resetting saved data would not help and would lose data.
 *
 * The error clears when `resetKey` changes. AppShell passes the location key,
 * so any navigation (a header link, Back, "Go to dashboard") tries the next
 * page fresh. Keying the boundary itself on the location would remount every
 * page on every navigation and drop in-memory state such as the mock exam
 * notices, so the reset happens in getDerivedStateFromProps instead.
 */
export default class RouteErrorBoundary extends Component {
  state = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    if (props.resetKey !== state.resetKey) {
      return { error: null, resetKey: props.resetKey };
    }
    return null;
  }

  render() {
    if (this.state.error) {
      return isChunkLoadError(this.state.error) ? <LoadFailedScreen /> : <RecoveryScreen />;
    }
    return this.props.children;
  }
}

function LoadFailedScreen() {
  const { pathname } = useLocation();
  const announce = useAnnounce();
  const headingRef = useRef(null);

  // Same focus rule as RecoveryScreen: the requested page is gone.
  useEffect(() => {
    headingRef.current?.focus();
    announce(LOAD_ANNOUNCEMENT);
  }, [announce]);

  return (
    <div className="max-w-2xl mx-auto px-4 py-12">
      <div
        className="rounded-xl border-2 p-6"
        style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--bg-surface)' }}
      >
        <div className="flex items-center gap-3 mb-3">
          <AlertTriangle size={28} aria-hidden="true" style={{ color: 'var(--warning-text)', flexShrink: 0 }} />
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-2xl font-bold"
            style={{ color: 'var(--text-primary)' }}
          >
            {LOAD_HEADING}
          </h1>
        </div>
        <p className="text-base mb-5" style={{ color: 'var(--text-secondary)' }}>
          Check your connection, then reload the page. Your saved data is not affected.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={BUTTON_CLASS}
            style={{ borderColor: 'var(--text-accent)', color: 'var(--text-accent)' }}
          >
            <RefreshCw size={18} aria-hidden="true" />
            Reload page
          </button>
          {pathname !== '/' && (
            <Link
              to="/"
              className={BUTTON_CLASS}
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
            >
              <Home size={18} aria-hidden="true" />
              Go to dashboard
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function RecoveryScreen() {
  const { pathname } = useLocation();
  const announce = useAnnounce();
  const headingRef = useRef(null);
  const resetBtnRef = useRef(null);
  const cancelBtnRef = useRef(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const area = AREAS.find((a) => a.match(pathname));

  // Focus the heading even on a fresh page load (usePageFocus would leave it
  // on the skip link): the page the user asked for is gone, and the recovery
  // choices follow the heading.
  useEffect(() => {
    headingRef.current?.focus();
    announce(ANNOUNCEMENT);
  }, [announce]);

  function handleExport() {
    downloadJson(backupFilename(), gatherExport());
    announce('Data exported. File downloaded.');
  }

  function handleReset() {
    for (const key of area.keys) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // Storage unavailable: the reload below shows the same screen again.
      }
    }
    announce('Data reset. Reloading.');
    // Hooks above this boundary (App's stats, missed and flagged banks) still
    // hold the damaged value in memory, and useLocalStorage can write that
    // value back. The reload runs in this same handler, right after the
    // removals, so no render or effect runs in between and the removal sticks.
    // Do not put an await or a timer before it.
    window.location.reload();
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-12">
      <div
        className="rounded-xl border-2 p-6"
        style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--bg-surface)' }}
      >
        <div className="flex items-center gap-3 mb-3">
          <AlertTriangle size={28} aria-hidden="true" style={{ color: 'var(--warning-text)', flexShrink: 0 }} />
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-2xl font-bold"
            style={{ color: 'var(--text-primary)' }}
          >
            {HEADING}
          </h1>
        </div>
        <p className="text-base mb-3" style={{ color: 'var(--text-secondary)' }}>
          An error stopped this page. Saved data for this area may be damaged, for example by a
          backup file that was changed by hand.
        </p>
        <p className="text-base mb-5" style={{ color: 'var(--text-secondary)' }}>
          {area
            ? 'Go to the dashboard to continue. If the error comes back, export your data to keep a copy, then reset the data for this area.'
            : 'Go to the dashboard to continue.'}
        </p>

        <div className="flex flex-wrap items-center gap-3">
          {pathname !== '/' && (
            <Link
              to="/"
              className={BUTTON_CLASS}
              style={{ borderColor: 'var(--text-accent)', color: 'var(--text-accent)' }}
            >
              <Home size={18} aria-hidden="true" />
              Go to dashboard
            </Link>
          )}
          <button
            type="button"
            onClick={handleExport}
            className={BUTTON_CLASS}
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
          >
            <Download size={18} aria-hidden="true" />
            Export my data
          </button>
          {area && !confirmingReset && (
            <button
              ref={resetBtnRef}
              type="button"
              onClick={() => {
                setConfirmingReset(true);
                // Move focus to the safe choice so the confirmation isn't missed
                setTimeout(() => cancelBtnRef.current?.focus(), 0);
              }}
              className={BUTTON_CLASS}
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
            >
              <RotateCcw size={18} aria-hidden="true" />
              Reset data for this area
            </button>
          )}
        </div>

        {area && confirmingReset && (
          <div className="mt-5">
            <p id="recovery-reset-question" className="text-base font-medium mb-3" style={{ color: 'var(--error-text)' }}>
              Delete your saved {area.label} on this device? You cannot undo this.
            </p>
            {/* Named by the question, so focus landing on Cancel reads it too */}
            <div
              role="group"
              aria-labelledby="recovery-reset-question"
              className="flex flex-wrap items-center gap-3"
            >
              <button
                type="button"
                onClick={handleReset}
                className={BUTTON_CLASS}
                style={{
                  borderColor: 'var(--error-border)',
                  color: 'var(--error-text)',
                  backgroundColor: 'var(--error-bg)',
                }}
              >
                Yes, reset
              </button>
              <button
                ref={cancelBtnRef}
                type="button"
                onClick={() => {
                  setConfirmingReset(false);
                  setTimeout(() => resetBtnRef.current?.focus(), 0);
                }}
                className={BUTTON_CLASS}
                style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
