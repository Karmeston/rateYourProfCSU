import { isMyPlan, orderPlans, type MyPlan, type PlanRef } from '../shared/course-directory';

// One line naming where the course sits; the detail page lists every plan.
export function PlanSummary({ plans, myPlan }: { plans: readonly PlanRef[]; myPlan: MyPlan | null }) {
  const [first] = orderPlans(plans, myPlan);
  return (
    <p className="card-plans">
      {isMyPlan(first, myPlan) && <span className="mine-badge">我的专业</span>}
      <span>
        {first.program}（{first.college}）
        {plans.length > 1 && ` 等 ${plans.length} 个培养方案`}
      </span>
    </p>
  );
}
