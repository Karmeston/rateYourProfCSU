import { isMyPlan, orderPlans } from '../shared/course-directory';
import { useCourseRelations } from './directory-data';
import { useMyPlan } from './my-plan';
import { PlanSummary } from './plan-summary';

const shownPlans = 6;

// Helps students confirm which entry is the course they took before reviewing it.
export function CourseRelations({ id }: { id: number }) {
  const relations = useCourseRelations(id);
  const { myPlan } = useMyPlan();
  if (!relations) return null;
  const plans = orderPlans(relations.plans, myPlan);
  const planItem = (plan: (typeof plans)[number]) => (
    <li key={plan.college + plan.program}>
      {isMyPlan(plan, myPlan) && <span className="mine-badge">我的专业</span>}
      <span>{plan.program}</span>
      <small>
        {plan.college}
        {plan.year !== null && ` · ${plan.year}版`}
      </small>
    </li>
  );
  return (
    <section className="course-relations" aria-labelledby="course-plans-title">
      <h2 id="course-plans-title">所在培养方案</h2>
      {plans.length ? (
        <>
          <ul className="plan-list">{plans.slice(0, shownPlans).map(planItem)}</ul>
          {plans.length > shownPlans && (
            <details>
              <summary>展开其余 {plans.length - shownPlans} 个方案</summary>
              <ul className="plan-list">{plans.slice(shownPlans).map(planItem)}</ul>
            </details>
          )}
          <p className="fine-print">按各专业已收录的最新方案统计，不含辅修。</p>
        </>
      ) : (
        <p className="fine-print">已收录的培养方案中没有这门课。评价前请核对课程代码是否与你所上的一致。</p>
      )}
      {relations.sameName.length > 0 && (
        <details className="same-name">
          <summary>还有 {relations.sameName.length} 门同名课程，请确认你上的是哪一门</summary>
          <ul>
            {relations.sameName.map(({ course, plans: others }) => (
              <li key={course.id}>
                <a href={`#/courses/${course.id}`}>
                  {course.code ?? '课程代码待补充'}
                  {course.department !== '待核实' && <small>{course.department}</small>}
                </a>
                {others.length > 0 && <PlanSummary plans={others} myPlan={myPlan} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
