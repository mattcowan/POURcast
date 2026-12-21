import { useEffect, useMemo, useState } from 'react';
import { areDomainsLoaded, getLoadedDomain, loadDomains } from '../data/questions/loadBanks';

/**
 * Load the question banks for the given domain ids.
 *
 * Returns `{ domains, error }`. `domains` is the array of loaded domain
 * objects in `ids` order, or null while any of them is still loading.
 * Readiness is read from the loader's cache during render, so banks that
 * are already loaded (preloaded, or used by an earlier route) are ready on
 * the first render with no loading frame. The returned array keeps its
 * identity while the ids stay the same, so it is safe in effect and memo
 * dependencies.
 *
 * @param {string[]} ids - known domain ids (see domainMeta.js)
 */
export function useBanks(ids) {
  const key = ids.join(',');
  const ready = areDomainsLoaded(ids);
  // Bumped when a load this hook started resolves, to re-read the cache.
  const [, setLoadCount] = useState(0);
  const [failure, setFailure] = useState(null);

  useEffect(() => {
    const list = key ? key.split(',') : [];
    if (areDomainsLoaded(list)) return undefined;
    let cancelled = false;
    loadDomains(list).then(
      () => {
        if (!cancelled) setLoadCount((n) => n + 1);
      },
      (error) => {
        if (!cancelled) setFailure({ key, error });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [key]);

  const domains = useMemo(() => {
    if (!ready) return null;
    const list = key ? key.split(',') : [];
    return list.map((id) => getLoadedDomain(id));
  }, [key, ready]);

  return { domains, error: !ready && failure?.key === key ? failure.error : null };
}
