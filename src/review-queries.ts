import { Hono } from 'hono';
import type { AppEnv } from './visitor.ts';
import { reviewTargets } from './review-targets.ts';
import { communityPageSize, type Review, type ReviewPage, type ReviewDimensionSummary } from '../shared/community.ts';
import { readPublicCache, writePublicCache } from './public-cache.ts';
import { parseReviewQuery, reviewCacheKey, reviewCacheSeconds } from './review-cache.ts';
import { fromDbRecommended, type OwnReviewRow } from './review-rows.ts';

const queries = new Hono<AppEnv>();
type ReviewRow = Omit<Review, 'recommended'> & { recommended: number | null };
type RatingCount = {
  rating: number;
  count: number;
  gradingSum: number | null;
  gradingCount: number;
  difficultySum: number | null;
  difficultyCount: number;
  workloadSum: number | null;
  workloadCount: number;
  recommendedYes: number | null;
  recommendedCount: number;
};
function summarizeDimensions(rows: RatingCount[]): ReviewDimensionSummary {
  let gradingSum = 0,
    gradingCount = 0,
    difficultySum = 0,
    difficultyCount = 0,
    workloadSum = 0,
    workloadCount = 0,
    recommendedYes = 0,
    recommendedCount = 0;
  for (const row of rows) {
    gradingSum += row.gradingSum ?? 0;
    gradingCount += row.gradingCount;
    difficultySum += row.difficultySum ?? 0;
    difficultyCount += row.difficultyCount;
    workloadSum += row.workloadSum ?? 0;
    workloadCount += row.workloadCount;
    recommendedYes += row.recommendedYes ?? 0;
    recommendedCount += row.recommendedCount;
  }
  return {
    grading: { average: gradingCount ? gradingSum / gradingCount : null, count: gradingCount },
    difficulty: {
      average: difficultyCount ? difficultySum / difficultyCount : null,
      count: difficultyCount,
    },
    workload: { average: workloadCount ? workloadSum / workloadCount : null, count: workloadCount },
    recommended: {
      rate: recommendedCount ? recommendedYes / recommendedCount : null,
      yes: recommendedYes,
      count: recommendedCount,
    },
  };
}

for (const { kind, reviews: table, foreignKey, votes, replies } of reviewTargets) {
  const visibility = kind === 'courses' ? ' AND is_listed = 1' : '';
  // 表名仅来自上面的固定配置，所有外部值都使用参数绑定。
  queries.get(`/${kind}/:id/reviews`, async (c) => {
    const parsed = parseReviewQuery(c.req.param('id'), c.req.queries());
    if (!parsed) return c.json({ error: '查询参数不合法' }, 400);
    const { id, offset } = parsed;
    const sort = parsed.sort;
    const rating = parsed.rating === null ? '' : String(parsed.rating);
    const visitorId = c.get('visitorId');
    const key = visitorId ? null : await reviewCacheKey(c, kind, parsed);
    if (key) {
      const cached = await readPublicCache<ReviewPage>(key);
      if (cached) return c.json(cached);
    }
    const helpful = sort === 'helpful';
    const voteCounts = (idColumn: 'r.id' | 'page.id') =>
      `(SELECT json_array(count(CASE WHEN v.value=1 THEN 1 END), count(CASE WHEN v.value=-1 THEN 1 END))
        FROM ${votes} v WHERE v.review_id=${idColumn})`;
    const voteOrder = helpful ? "json_extract(voteCounts, '$[0]') DESC, json_extract(voteCounts, '$[1]') ASC," : '';
    const [target, counts, entries, own] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT id FROM ${kind} WHERE id = ?${visibility}`).bind(id),
      c.env.DB.prepare(
        `SELECT rating, count(*) AS count,
          sum(grading) AS gradingSum, count(grading) AS gradingCount,
          sum(difficulty) AS difficultySum, count(difficulty) AS difficultyCount,
          sum(workload) AS workloadSum, count(workload) AS workloadCount,
          sum(CASE WHEN recommended = 1 THEN 1 ELSE 0 END) AS recommendedYes,
          count(recommended) AS recommendedCount
          FROM ${table} WHERE ${foreignKey} = ? AND status = 'published'
          AND withdrawn_at IS NULL AND EXISTS (SELECT 1 FROM ${kind} WHERE id=?${visibility}) GROUP BY rating`,
      ).bind(id, id),
      c.env.DB.prepare(
        `WITH candidates AS ${helpful ? 'MATERIALIZED' : 'NOT MATERIALIZED'} (
          SELECT r.id, r.created_at, ${helpful ? voteCounts('r.id') : 'NULL'} AS voteCounts
          FROM ${table} r WHERE ${foreignKey} = ? AND status = 'published' AND withdrawn_at IS NULL
          ${rating ? 'AND rating = ?' : ''}
          AND EXISTS (SELECT 1 FROM ${kind} WHERE id=?${visibility})
        ), page AS MATERIALIZED (
          SELECT id, voteCounts FROM candidates
          ORDER BY ${voteOrder} created_at DESC, id DESC LIMIT ? OFFSET ?
        ), counted AS MATERIALIZED (
          SELECT page.id, ${helpful ? 'page.voteCounts' : voteCounts('page.id')} AS voteCounts FROM page
        )
        SELECT r.id, r.rating, r.body, r.created_at, r.updated_at, r.term, r.teacher_name AS teacherName,
        r.grading, r.difficulty, r.workload, r.recommended,
        coalesce(r.visitor_id=?,0) AS isMine,
        json_extract(counted.voteCounts, '$[0]') AS likes,
        json_extract(counted.voteCounts, '$[1]') AS dislikes,
        coalesce((SELECT value FROM ${votes} v WHERE v.review_id=r.id AND v.voter_id=?),0) AS myVote,
        (SELECT count(*) FROM ${replies} p WHERE p.review_id=r.id AND p.status='published') AS replyCount
        FROM counted JOIN ${table} r ON r.id=counted.id
        ORDER BY ${voteOrder} r.created_at DESC, r.id DESC`,
      ).bind(
        id,
        ...(rating ? [Number(rating)] : []),
        id,
        communityPageSize + 1,
        offset,
        visitorId ?? '',
        visitorId ?? '',
      ),
      ...(visitorId ? [c.env.DB.prepare(
        `SELECT id,rating,body,status,revision,withdrawn_at,term,teacher_name AS teacherName,
        grading,difficulty,workload,recommended
        FROM ${table} WHERE ${foreignKey}=? AND visitor_id=?`,
      ).bind(id, visitorId)] : []),
    ]);
    if (!target.results.length) return c.json({ error: '评价对象不存在' }, 404);
    const histogram = counts.results as RatingCount[];
    const count = histogram.reduce((sum, row) => sum + row.count, 0);
    const total = histogram.reduce((sum, row) => sum + row.rating * row.count, 0);
    const distribution = [5, 4, 3, 2, 1].map((rating) => ({
      rating,
      count: histogram.find((row) => row.rating === rating)?.count ?? 0,
    }));
    const ownRow = own?.results[0] as OwnReviewRow | undefined;
    const page: ReviewPage = {
      reviews: (entries.results as ReviewRow[]).slice(0, communityPageSize).map((row) => ({
        ...row,
        recommended: fromDbRecommended(row.recommended),
      })),
      myReview: ownRow ? { ...ownRow, recommended: fromDbRecommended(ownRow.recommended) } : null,
      summary: {
        count,
        average: count ? total / count : null,
        distribution,
        dimensions: summarizeDimensions(histogram),
      },
      total: rating ? distribution.find((row) => row.rating === Number(rating))!.count : count,
      limit: communityPageSize,
      offset,
      sort,
      rating: rating ? Number(rating) : null,
      hasMore: entries.results.length > communityPageSize,
    };
    if (key) await writePublicCache(key, page, reviewCacheSeconds);
    return c.json(page);
  });
}

export default queries;
