import { useEffect, useRef } from 'react';
import { usePageFocus } from '../../hooks/usePageFocus';
import { preloadCourse } from '../../data/questions/loadBanks';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import DomainCard from './DomainCard';
import MissedBankCard from './MissedBankCard';
import FlaggedBankCard from './FlaggedBankCard';
import CourseSelector from './CourseSelector';
import PracticeTestCard from './PracticeTestCard';

const COURSE_INFO = {
  cpacc: {
    title: 'IAAP CPACC',
    subtitle: 'Certified Professional in Accessibility Core Competencies',
  },
  was: {
    title: 'IAAP WAS',
    subtitle: 'Web Accessibility Specialist',
  },
};

export default function Dashboard({ cpaccDomains, wasDomains, stats, missedBank, flaggedBank, onStartReview }) {
  const headingRef = useRef(null);
  const [storedCourse, setActiveCourse] = useLocalStorage('pourcast-course', 'cpacc');
  const activeCourse = COURSE_INFO[storedCourse] ? storedCourse : 'cpacc';

  usePageFocus(headingRef);

  // Switching course tabs fetches that course's banks while the browser is
  // idle, so its quiz routes rarely show a loading state.
  useEffect(() => {
    preloadCourse(activeCourse);
  }, [activeCourse]);

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <CourseSelector activeCourse={activeCourse} onSelect={setActiveCourse} />

      {Object.entries(COURSE_INFO).map(([courseKey, { title, subtitle }]) => {
        const isActive = activeCourse === courseKey;
        const courseDomains = courseKey === 'cpacc' ? cpaccDomains : wasDomains;

        return (
          <div
            key={courseKey}
            id={`${courseKey}-panel`}
            role="tabpanel"
            aria-labelledby={`${courseKey}-tab`}
            hidden={!isActive}
          >
            <div className="text-center mb-8">
              <h1
                ref={isActive ? headingRef : null}
                tabIndex={-1}
                className="text-3xl font-bold mb-2"
                style={{ color: 'var(--text-primary)' }}
              >
                {title}
              </h1>
              <p style={{ color: 'var(--text-muted)' }}>
                {subtitle}
              </p>
            </div>

            {missedBank && (() => {
              const missedCount = missedBank.getMissedIds(courseKey).length;
              return missedCount > 0 ? (
                <section aria-label="Missed questions review" className="mb-6">
                  <MissedBankCard
                    courseId={courseKey}
                    count={missedCount}
                    onStartReview={onStartReview}
                  />
                </section>
              ) : null;
            })()}

            {flaggedBank && (() => {
              const flaggedCount = flaggedBank.getFlaggedCount(courseKey);
              return flaggedCount > 0 ? (
                <section aria-label="Flagged questions review" className="mb-6">
                  <FlaggedBankCard
                    courseId={courseKey}
                    count={flaggedCount}
                  />
                </section>
              ) : null;
            })()}

            <section aria-label="Mock exam" className="mb-6">
              <PracticeTestCard courseId={courseKey} />
            </section>

            <section aria-label="Study domains">
              <h2 className="text-lg font-semibold mb-4" style={{ color: 'var(--text-secondary)' }}>Domains</h2>
              <div className="space-y-4">
                {courseDomains.map((domain) => (
                  <DomainCard
                    key={domain.id}
                    domain={domain}
                    domainStats={stats.domainStats?.[domain.id]}
                  />
                ))}
              </div>
            </section>
          </div>
        );
      })}
    </div>
  );
}
