import type { OwnReview } from '../shared/community.ts';

export type OwnReviewRow = Omit<OwnReview, 'recommended'> & { recommended: number | null };
export const toDbRecommended = (value: boolean | null) => (value === null ? null : value ? 1 : 0);
export const fromDbRecommended = (value: number | null) => (value === null ? null : value === 1);
