/**
 * Domain metadata: everything about a question bank except its questions.
 *
 * The dashboard, the stats updater and the activity page need only these
 * fields, so they ship in the main bundle. The question arrays live in the
 * per-domain bank files, which load on demand (see loadBanks.js) and spread
 * this metadata into the domain object they export, so a loaded domain has
 * the same shape it always had.
 *
 * Order matters: it is the dashboard order, and the index within a course
 * drives `completedDomains` in App.jsx.
 *
 * `color` is a CSS value for the icon tile background. The variables are
 * defined per theme in index.css.
 */
export const DOMAIN_META = [
  {
    id: 'domain1',
    courseId: 'cpacc',
    title: 'Disabilities, Barriers & Assistive Technologies',
    iconName: 'user',
    color: 'var(--domain-tile-domain1)',
    description: 'Models of disability, types of disabilities, barriers, and assistive technologies.',
  },
  {
    id: 'domain2',
    courseId: 'cpacc',
    title: 'Accessibility & Universal Design',
    iconName: 'brain',
    color: 'var(--domain-tile-domain2)',
    description: 'WCAG principles, universal design, UDL, and accessibility concepts.',
  },
  {
    id: 'domain3',
    courseId: 'cpacc',
    title: 'Standards, Laws & Management Strategies',
    iconName: 'scale',
    color: 'var(--domain-tile-domain3)',
    description: 'Legal frameworks, ICT standards, organizational strategies, and procurement.',
  },
  {
    id: 'was-domain1',
    courseId: 'was',
    title: 'Creating Accessible Web Solutions',
    iconName: 'code',
    color: 'var(--domain-tile-was-domain1)',
    description: 'WCAG, ARIA, progressive enhancement, SPAs, and building accessible UI components.',
  },
  {
    id: 'was-domain2',
    courseId: 'was',
    title: 'Identifying Accessibility Issues',
    iconName: 'code',
    color: 'var(--domain-tile-was-domain2)',
    description: 'Accessibility tree, accessible names, WCAG-EM, ACT rules, testing strategies, and QA.',
  },
  {
    id: 'was-domain3',
    courseId: 'was',
    title: 'Remediating Accessibility Issues',
    iconName: 'wrench',
    color: 'var(--domain-tile-was-domain3)',
    description: 'Prioritizing issues, recommending fixes, procurement, and organizational strategy.',
  },
];

export const DOMAIN_META_BY_ID = Object.fromEntries(DOMAIN_META.map((d) => [d.id, d]));

export const DOMAIN_META_BY_COURSE = {
  cpacc: DOMAIN_META.filter((d) => d.courseId === 'cpacc'),
  was: DOMAIN_META.filter((d) => d.courseId === 'was'),
};

export const ALL_DOMAIN_IDS = DOMAIN_META.map((d) => d.id);

/**
 * Domain ids of a course, in dashboard order; [] for an unknown course.
 * Own-property check: the course id can come from the URL, and a value such
 * as "constructor" must not reach Object.prototype.
 */
export function getCourseDomainIds(courseId) {
  if (!Object.hasOwn(DOMAIN_META_BY_COURSE, courseId)) return [];
  return DOMAIN_META_BY_COURSE[courseId].map((d) => d.id);
}

/** True when `id` names a real domain (own property, not a prototype key). */
export function isDomainId(id) {
  return Object.hasOwn(DOMAIN_META_BY_ID, id);
}
