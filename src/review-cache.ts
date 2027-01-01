import type { ReviewPage } from '../shared/community.ts';
import type { Context } from 'hono';
import type { AppEnv } from './visitor.ts';
import { isResourceId } from './validation.ts';

export type ReviewQuery = {
  id: number;
  offset: number;
  sort: ReviewPage['sort'];
  rating: number | null;
};
export const reviewCacheSeconds = 60;
export function parseReviewQuery(rawId: string, query: Record<string, string[]>): ReviewQuery | null {
  const offset = query.offset?.[0] ?? '0';
  const sort = query.sort?.[0] ?? 'latest';
  const rating = query.rating?.[0] ?? '';
  if (
    !isResourceId(rawId) ||
    Object.entries(query).some(
      ([key, values]) => !['offset', 'sort', 'rating'].includes(key) || values.length !== 1,
    ) ||
    (sort !== 'latest' && sort !== 'helpful') ||
    (query.rating && !/^[1-5]$/.test(rating)) ||
    !/^(0|[1-9]\d*)$/.test(offset) ||
    Number(offset) > 100000
  )
    return null;
  return { id: Number(rawId), offset: Number(offset), sort, rating: rating ? Number(rating) : null };
}

// The write transaction advances the version for every sort, filter and page at once.
export async function cacheVersion(db: D1Database, scope: string) {
  const row = await db.prepare('SELECT version FROM review_cache_versions WHERE scope=?')
    .bind(scope).first<{ version: number }>();
  return row?.version ?? 0;
}

export async function reviewCacheKey(c: Context<AppEnv>, kind: string, query: ReviewQuery) {
  const params = new URLSearchParams({
    v: '2',
    epoch: String(await cacheVersion(c.env.DB, `${kind}/${query.id}`)),
    offset: String(query.offset),
    sort: query.sort,
    rating: query.rating === null ? '' : String(query.rating),
  });
  return new URL(`/api/${kind}/${query.id}/reviews?${params}`, c.req.url).href;
}
