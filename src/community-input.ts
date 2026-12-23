import {
  validTerm,
  validTeacher,
  validDimensionScore,
  validRecommended,
  type ReviewContext,
  type ReviewDimensions,
} from '../shared/community.ts';
export function objectInput(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
export function textInput(value: unknown, max: number) {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= max &&
    !value.includes('\0')
  );
}
export function contextInput(data: Record<string, unknown>): ReviewContext | null {
  const term = data.term ?? null;
  const teacherName = data.teacherName ?? null;
  return validTerm(term) && validTeacher(teacherName)
    ? {
        term: term as string | null,
        teacherName: typeof teacherName === 'string' ? teacherName.trim() : null,
      }
    : null;
}
export function dimensionsInput(data: Record<string, unknown>): ReviewDimensions | null {
  const grading = data.grading ?? null;
  const difficulty = data.difficulty ?? null;
  const workload = data.workload ?? null;
  const recommended = data.recommended ?? null;
  return validDimensionScore(grading) &&
    validDimensionScore(difficulty) &&
    validDimensionScore(workload) &&
    validRecommended(recommended)
    ? {
        grading: grading as number | null,
        difficulty: difficulty as number | null,
        workload: workload as number | null,
        recommended: recommended as boolean | null,
      }
    : null;
}
export function sourceUrl(value: unknown): string | null | false {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : false;
  } catch {
    return false;
  }
}
