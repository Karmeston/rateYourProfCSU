import { useEffect, useRef, useState } from 'react';
import {
  courseCategories,
  courseCategoryFilters,
  type CourseSummary,
} from '../shared/catalog';
import { electiveTypes } from '../shared/electives';
import { Icon } from './icons';
import {
  catalogHref,
  defaultFilters,
  pageSize,
  type CatalogFilters,
  type CatalogRoute,
} from './routing';
import { Stars } from './stars';
import { EmptyState, ErrorState, LoadingCards, PageNumber } from './ui';
import { CatalogFiltersPanel } from './catalog-filters';
import { useDirectory } from './directory-data';
import { useMyPlan } from './my-plan';
import type { MyPlan, PlanRef } from '../shared/course-directory';
import { PlanSummary } from './plan-summary';

function Search({ route }: { route: CatalogRoute }) {
  const [query, setQuery] = useState(route.q);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setQuery(route.q), [route.q]);
  return (
    <form
      className="search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        window.location.hash = catalogHref(route, { q: query.trim(), offset: 0 });
      }}
    >
      <Icon name="search" size={22} />
      <input
        ref={input}
        id="course-search"
        type="search"
        maxLength={100}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="搜索课程名称或代码"
        placeholder="搜索课程名称或代码"
      />
      {query ? (
        <button
          className="icon-button"
          type="button"
          aria-label="清空搜索输入"
          onClick={() => {
            setQuery('');
            input.current?.focus();
          }}
        >
          <Icon name="close" />
        </button>
      ) : (
        <kbd>/</kbd>
      )}
      <button className="primary-button" type="submit">
        搜索 <Icon name="arrow" size={17} />
      </button>
    </form>
  );
}

function CourseCard({
  course,
  from,
  showRatings,
  plans,
  myPlan,
}: {
  course: CourseSummary;
  from: string;
  showRatings: boolean;
  plans?: readonly PlanRef[];
  myPlan: MyPlan | null;
}) {
  return (
    <li className="course-card">
      {course.category && (
        <div className="card-top">
          <span className={`category-badge ${course.category}`}>
            <i />
            {courseCategories[course.category]}
          </span>
          {course.category === 'elective' && course.electiveType && (
            <span className="elective-type-label">{electiveTypes[course.electiveType]}</span>
          )}
        </div>
      )}
      <div className="card-content">
        <h2>
          <a
            className="course-link"
            href={`#/courses/${course.id}?from=${encodeURIComponent(from)}`}
          >
            {course.name}
          </a>
        </h2>
        {course.department !== '待核实' && <p className="metadata">{course.department}</p>}
        {plans?.length ? <PlanSummary plans={plans} myPlan={myPlan} /> : null}
        <div className="card-code">
          {course.code ?? '课程代码待补充'}
          {course.id < 0 && <span className="demo-badge">演示</span>}
        </div>
      </div>
      <div className={`card-footer${!showRatings ? ' placeholder' : course.average === null ? ' unrated-footer' : ''}`}>
        {!showRatings ? (
          <span className="metadata">查看课程评价</span>
        ) : course.average === null ? (
          <div className="unrated">
            <span>—</span>
            <div>暂无评价</div>
          </div>
        ) : (
          <div
            className="catalog-rating"
            aria-label={`${course.average.toFixed(1)} 分，${course.reviewCount} 条评价`}
          >
            <strong>{course.average.toFixed(1)}</strong>
            <div>
              <Stars rating={course.average} />
              <small>{course.reviewCount} 条评价</small>
            </div>
          </div>
        )}
        <Icon name="arrow" size={19} />
      </div>
    </li>
  );
}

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
        <Search route={route} />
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
