import { useEffect, useRef } from 'react';
import { useBanks } from '../../hooks/useBanks';
import { useAnnounce } from '../../hooks/useAnnounce';
import { usePageFocus } from '../../hooks/usePageFocus';

/**
 * Renders `children(domains)` once the question banks for `domainIds` have
 * loaded, and a loading state until then.
 *
 * The page inside mounts only after its banks arrive, so its own mount-time
 * logic (usePageFocus, QuizCard's focus on a new question, the quiz start
 * and stale-result checks) runs once, against complete data, exactly as it
 * did when the banks were bundled. Focus is not put on the loading state:
 * it goes to the page heading when the page mounts.
 *
 * @param {object} props
 * @param {string[]} props.domainIds - known domain ids (see domainMeta.js)
 * @param {(domains: object[]) => import('react').ReactNode} props.children
 */
export default function BankGate({ domainIds, children }) {
  const { domains, error } = useBanks(domainIds);
  if (domains) return children(domains);
  if (error) return <BankError />;
  return <BankLoading />;
}

function BankLoading() {
  const announce = useAnnounce();

  // The visible text is not in a live region (it is inserted with its
  // content, which screen readers do not announce), so say it through the
  // app's persistent LiveRegion.
  useEffect(() => {
    announce('Loading questions...');
  }, [announce]);

  // An h1 so the page keeps one top-level heading while it waits. It does
  // not take focus: focus goes to the real page heading when it mounts.
  return (
    <div className="flex items-center justify-center py-20">
      <h1 className="text-base font-normal" style={{ color: 'var(--text-muted)' }}>
        Loading questions...
      </h1>
    </div>
  );
}

function BankError() {
  const headingRef = useRef(null);
  const announce = useAnnounce();
  usePageFocus(headingRef);

  useEffect(() => {
    announce('The questions could not load.');
  }, [announce]);

  return (
    <div className="max-w-2xl mx-auto px-4 py-12 text-center">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-2xl font-bold mb-3"
        style={{ color: 'var(--text-primary)' }}
      >
        The questions could not load
      </h1>
      <p className="text-base mb-6" style={{ color: 'var(--text-secondary)' }}>
        Check your connection, then reload the page.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="px-4 py-2.5 rounded-xl text-base font-medium border-2 hover-surface"
        style={{
          borderColor: 'var(--border-default)',
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-primary)',
        }}
      >
        Reload page
      </button>
    </div>
  );
}
