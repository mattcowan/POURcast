import { getCourseDomainIds } from './domainMeta';

/**
 * On-demand loading for the question banks.
 *
 * Each bank is its own chunk, fetched with import() the first time a route
 * needs it. Loaded domains are cached for the life of the page, so a route
 * that mounts after its banks arrived renders synchronously with no loading
 * state. A failed import is not cached: the next request tries again.
 */
const IMPORTERS = {
  domain1: () => import('./cpacc-domain1').then((m) => m.domain1),
  domain2: () => import('./cpacc-domain2').then((m) => m.domain2),
  domain3: () => import('./cpacc-domain3').then((m) => m.domain3),
  'was-domain1': () => import('./was-domain1').then((m) => m.wasDomain1),
  'was-domain2': () => import('./was-domain2').then((m) => m.wasDomain2),
  'was-domain3': () => import('./was-domain3').then((m) => m.wasDomain3),
};

const loaded = new Map();
const pending = new Map();

/** The loaded domain object (with questions), or undefined if not loaded yet. */
export function getLoadedDomain(id) {
  return loaded.get(id);
}

/** True when every id is loaded. An empty list is trivially loaded. */
export function areDomainsLoaded(ids) {
  return ids.every((id) => loaded.has(id));
}

function loadDomain(id) {
  if (loaded.has(id)) return Promise.resolve(loaded.get(id));
  if (!Object.hasOwn(IMPORTERS, id)) {
    return Promise.reject(new Error(`Unknown question bank: ${id}`));
  }
  if (!pending.has(id)) {
    const promise = IMPORTERS[id]().then(
      (domain) => {
        loaded.set(id, domain);
        pending.delete(id);
        return domain;
      },
      (err) => {
        pending.delete(id);
        throw err;
      }
    );
    pending.set(id, promise);
  }
  return pending.get(id);
}

/** Load the given domains; resolves to the domain objects in `ids` order. */
export function loadDomains(ids) {
  return Promise.all(ids.map(loadDomain));
}

/** The loaded domains of a course in dashboard order, or null if any is missing. */
export function getLoadedCourse(courseId) {
  const ids = getCourseDomainIds(courseId);
  return areDomainsLoaded(ids) ? ids.map((id) => loaded.get(id)) : null;
}

/**
 * Fetch a course's banks when the browser is idle, so the routes that need
 * them rarely show a loading state. Errors are ignored here: the route that
 * needs the bank retries and reports the failure itself.
 */
export function preloadCourse(courseId) {
  const ids = getCourseDomainIds(courseId);
  if (ids.length === 0 || areDomainsLoaded(ids)) return;
  const run = () => {
    loadDomains(ids).catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 3000 });
  } else {
    setTimeout(run, 200);
  }
}
