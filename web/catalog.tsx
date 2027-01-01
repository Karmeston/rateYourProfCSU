import { useState } from 'react';
import { courseCategoryFilters } from '../shared/catalog';
import { electiveTypes } from '../shared/electives';
import { Icon } from './icons';
import {
  catalogHref,
  defaultFilters,
  pageSize,
  type CatalogFilters,
  type CatalogRoute,
} from './routing';
import { CatalogSearch } from './catalog-search';
import { EmptyState, ErrorState, LoadingCards, PageNumber } from './ui';
import { CatalogFiltersPanel } from './catalog-filters';
import { useDirectory } from './directory-data';
import { useMyPlan } from './my-plan';
import type { MyPlan } from '../shared/course-directory';
import { CourseCard } from './course-card';

// Reviews are scarce, so the open catalog points students at courses they have taken.
function ReviewInvite({ myPlan, chooseCollege }: { myPlan: MyPlan | null; chooseCollege: () => void }) {
  return (
    <aside className="review-invite">
      <p>
        <strong>上过的课，评一评</strong>
        <span>匿名分享课堂体验，帮下一届同学选课。</span>
      </p>
      {myPlan ? (
        <a className="secondary-button" href={catalogHref(defaultFilters, { college: myPlan.college, program: myPlan.program })}>
          评价{myPlan.program || myPlan.college}的课程
        </a>
      ) : (
        <button
          type="button"
          className="secondary-button"
          onClick={chooseCollege}
        >
          从我的专业开始
        </button>
      )}
    </aside>
  );
}

export function Catalog({ route }: { route: CatalogRoute }) {
  const href = (patch: Partial<CatalogFilters>) => catalogHref(route, patch);
  const savedPlan = useMyPlan();
  const { data, facets, planIndex, error, retry, showRatings, ratingsLoading, ratingsError, retryRatings } =
    useDirectory(route, savedPlan.myPlan);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>(() => {
    // Phones default to the denser list until the student picks a layout.
    const phone = window.matchMedia?.('(max-width: 560px)').matches ?? false;
    try {
      const saved = localStorage.getItem('csu-catalog-view');
      return saved === 'list' || saved === 'grid' ? saved : phone ? 'list' : 'grid';
    } catch {
      return phone ? 'list' : 'grid';
    }
  });
  function changeView(value: 'grid' | 'list') {
    setView(value);
    try {
      localStorage.setItem('csu-catalog-view', value);
    } catch {
      /* 当前页面仍可切换布局。 */
    }
  }
  const filtered = !!(
    route.q ||
    route.category ||
    route.electiveType ||
    route.department ||
    route.college ||
    route.program
  );
  const title = route.q ? `“${route.q}”的搜索结果` : '课程广场';
  return (
    <div className="catalog-page">
      <section className="catalog-intro">
        <h1>课程广场</h1>
        <CatalogSearch route={route} />
      </section>
      {!filtered && !route.offset && (
        <ReviewInvite
          myPlan={savedPlan.myPlan}
          chooseCollege={() => {
            setFiltersOpen(true);
            // The panel may have been collapsed; focus once it is rendered.
            requestAnimationFrame(() => {
              const select = document.getElementById('college-filter');
              select?.scrollIntoView({ block: 'center' });
              select?.focus();
            });
          }}
        />
      )}
      <div className="catalog-layout">
        <section className="catalog-content" aria-label={title}>
          <div className="section-heading">
            <div>
              {route.q && <strong className="results-title">{title}</strong>}
              <span className="result-count" role="status">
                {data ? `${data.total} 门课程` : '正在查找…'}
              </span>
            </div>
            <div className="view-toggle" role="group" aria-label="课程展示方式">
              <button
                aria-label="网格视图"
                aria-pressed={view === 'grid'}
                onClick={() => changeView('grid')}
              >
                <Icon name="grid" size={18} />
              </button>
              <button
                aria-label="列表视图"
                aria-pressed={view === 'list'}
                onClick={() => changeView('list')}
              >
                <Icon name="list" size={18} />
              </button>
            </div>
          </div>
          <CatalogFiltersPanel
            route={route}
            facets={facets}
            {...savedPlan}
            filtersOpen={filtersOpen}
            setFiltersOpen={setFiltersOpen}
          />
          {ratingsLoading && <p className="fine-print" role="status">正在加载评分…</p>}
          {ratingsError && data && (
            <p className="fine-print" role="status">
              {route.sort === 'rating' || route.sort === 'reviews' ? '评分排序暂不可用' : '评分暂不可用'}，仍可正常查课。 <button type="button" onClick={retryRatings}>重试</button>
            </p>
          )}
          {filtered && (
            <div className="filter-chips" aria-label="已选筛选条件">
              {route.q && (
                <a href={href({ q: '', offset: 0 })} aria-label="移除搜索条件">
                  搜索：{route.q}
                  <Icon name="close" size={13} />
                </a>
              )}
              {route.category && (
                <a href={href({ category: '', offset: 0 })} aria-label="移除课程类型筛选">
                  {courseCategoryFilters[route.category]}
                  <Icon name="close" size={13} />
                </a>
              )}
              {route.department && (
                <a href={href({ department: '', offset: 0 })} aria-label="移除学院筛选">
                  {route.department}
                  <Icon name="close" size={13} />
                </a>
              )}
              {route.electiveType && (
                <a href={href({ electiveType: '', offset: 0 })} aria-label="移除公选课类别筛选">
                  {route.electiveType === 'unknown'
                    ? '类别待核实'
                    : electiveTypes[route.electiveType]}
                  <Icon name="close" size={13} />
                </a>
              )}
              {route.program && (
                <a href={href({ program: '', offset: 0 })} aria-label="移除专业筛选">
                  {route.program}
                  <Icon name="close" size={13} />
                </a>
              )}
              {route.college && (
                <a href={href({ college: '', program: '', offset: 0 })} aria-label="移除培养学院筛选">
                  {route.college}
                  <Icon name="close" size={13} />
                </a>
              )}
              <a className="clear-filters" href={catalogHref(defaultFilters)}>
                清除筛选
              </a>
            </div>
          )}
          {error ? (
            <ErrorState message={error} retry={retry} />
          ) : !data ? (
            <LoadingCards />
          ) : data.courses.length ? (
            <>
              <ul className={`course-list ${view === 'grid' ? 'course-grid' : 'course-rows'}`}>
                {data.courses.map((course) => (
                  <CourseCard
                    key={course.id}
                    course={course}
                    from={catalogHref(route)}
                    showRatings={showRatings}
                    plans={planIndex?.get(course.id)}
                    myPlan={savedPlan.myPlan}
                  />
                ))}
              </ul>
              <div className="catalog-bottom">
                <span>
                  显示 {route.offset + 1}–{route.offset + data.courses.length} / {data.total} 门课程
                </span>
                {(route.offset > 0 || data.hasMore) && (
                  <nav className="pagination" aria-label="课程分页">
                    {route.offset > 0 ? (
                      <a href={href({ offset: Math.max(0, route.offset - pageSize) })}>上一页</a>
                    ) : (
                      <span>上一页</span>
                    )}
                    <PageNumber
                      offset={route.offset}
                      limit={pageSize}
                      total={data.total}
                      hasMore={data.hasMore}
                    />
                    {data.hasMore ? (
                      <a href={href({ offset: route.offset + pageSize })}>下一页</a>
                    ) : (
                      <span>下一页</span>
                    )}
                  </nav>
                )}
              </div>
            </>
          ) : (
            <EmptyState
              title={
                route.offset
                  ? '这一页已经没有课程了'
                  : filtered
                    ? '没有找到匹配的课程'
                    : '课程目录正在准备中'
              }
              action={
                <a
                  className="secondary-button"
                  href={route.offset ? href({ offset: 0 }) : catalogHref(defaultFilters)}
                >
                  {route.offset ? '回到第一页' : '查看全部课程'}
                </a>
              }
            >
              {filtered
                ? '试试更短的关键词，或移除部分筛选条件。'
                : '已收录且可展示的课程会出现在这里。'}
            </EmptyState>
          )}
        </section>
      </div>
    </div>
  );
}
