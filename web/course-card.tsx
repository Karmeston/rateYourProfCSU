import { courseCategories, type CourseSummary } from '../shared/catalog';
import type { MyPlan, PlanRef } from '../shared/course-directory';
import { electiveTypes } from '../shared/electives';
import { Icon } from './icons';
import { PlanSummary } from './plan-summary';
import { Stars } from './stars';

export function CourseCard({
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
          {course.category === 'elective' && course.isMooc && (
            <span className="mooc-badge">MOOC</span>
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
        {course.category !== 'elective' && plans?.length ? <PlanSummary plans={plans} myPlan={myPlan} /> : null}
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
