import { getQuestionsByIds } from './getQuestionsByIds';

/**
 * Build the pseudo-domain for a missed-questions review quiz.
 *
 * `isReviewDomain` tells QuizView to start it in review mode (no domain
 * stats) when it starts the quiz itself, e.g. after a reload on the route.
 *
 * @param {string} courseId - 'cpacc' | 'was'
 * @param {number[]} missedIds - question ids from the missed bank
 * @param {object[]} domains - the course's loaded domains (with questions)
 */
export function buildReviewDomain(courseId, missedIds, domains) {
  return {
    id: `review-${courseId}`,
    courseId,
    title: 'Missed Questions Review',
    isReviewDomain: true,
    questions: getQuestionsByIds(missedIds, domains),
  };
}
