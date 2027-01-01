import type { Course, CourseCatalog, CourseCatalogPage, CourseCategory, CourseSummary } from './catalog.ts';
import { electiveTypes, type ElectiveType } from './electives.ts';
import { aliasCodesForQuery, courseAliases } from './course-aliases.ts';
import {
  indexCourseText,
  normalizeSearchText,
  prepareCourseQuery,
  scoreCourseMatch,
} from './course-search.ts';

export type DirectorySnapshot = {
  version: 2;
  departments: string[];
  courses: [id: number, name: string, code: string | null, department: number, category: CourseCategory | null, electiveType: ElectiveType | null][];
  mooc?: [id: number, platform: string | null][];
  programs: [name: string, versions: [year: number | null, courseIds: number[]][]][];
  colleges: [name: string, programs: [name: string, versions: [year: number | null, courseIds?: number[]][]][]][];
};

export const isMinorProgram = (name: string) => /辅修/.test(name);

export function latestPlanYear(years: Iterable<number | null>) {
  let latest: number | null | undefined;
  for (const year of years) {
    if (latest === undefined || (year !== null && (latest === null || year > latest))) {
      latest = year;
    }
  }
  return latest;
}

// Keeps the display order of the type list, whatever order the data arrives in.
export const listElectiveTypes = (used: ReadonlySet<string | null>) =>
  (Object.keys(electiveTypes) as ElectiveType[]).filter((type) => used.has(type));

export type CourseRating = [id: number, average: number, count: number];
export type PlanRef = { college: string; program: string; year: number | null };
export type DirectoryCourse = Omit<Course, 'departmentSourceYear'>;
const searchText = normalizeSearchText;

export function openDirectory(snapshot: DirectorySnapshot) {
  if (snapshot.version !== 2) throw new Error('Unsupported course directory');
  const departments = snapshot.departments.map((name) => ({ name, count: 0 }));
  const moocById = new Map(snapshot.mooc ?? []);
  const courses = snapshot.courses.map(([id, name, code, index, category, electiveType]) => {
    const department = departments[index];
    department.count++;
    const isMooc = moocById.has(id);
    const moocPlatform = moocById.get(id) ?? null;
    return {
      id,
      name,
      code,
      department: department.name,
      category,
      electiveType,
      ...(isMooc ? { isMooc: true, moocPlatform } : {}),
    };
  });
  const programs = new Map(
    snapshot.programs.map(([name, versions]) => [
      name,
      new Map(versions),
    ]),
  );
  const colleges = new Map(snapshot.colleges.map(([college, members]) => [college, new Map(
    members.map(([name, years]) => [
      name, new Map(years.map(([year, ids]) => [year, ids ?? programs.get(name)?.get(year) ?? []])),
    ]),
  )]));
  const usedTypes = new Set(courses.map((course) => course.electiveType));
  const facets: CourseCatalog['facets'] = {
    departments,
    programs: snapshot.programs.map(([name, versions]) => ({ name, years: versions.map(([year]) => year) })),
    electiveTypes: listElectiveTypes(usedTypes),
  };
  const collegeFacets = snapshot.colleges.map(([name, members]) => ({
    name, programs: members.map(([name, years]) => ({ name, years: years.map(([year]) => year) })),
  }));
  const searchTerms = new Map(courses.map((course) => [course.id, indexCourseText(course)]));
  // Latest major plans (minors excluded) that list each course, under the college that runs the plan.
  const planIndex = new Map<number, PlanRef[]>();
  for (const [college, members] of colleges) {
    for (const [program, years] of members) {
      if (isMinorProgram(program)) continue;
      const year = latestPlanYear(years.keys());
      if (year === undefined) continue;
      for (const id of years.get(year) ?? []) {
        const plans = planIndex.get(id);
        if (plans) plans.push({ college, program, year });
        else planIndex.set(id, [{ college, program, year }]);
      }
    }
  }
  const sameName = new Map<string, DirectoryCourse[]>();
  for (const course of courses) {
    const key = searchTerms.get(course.id)!.name;
    const group = sameName.get(key);
    if (group) group.push(course);
    else sameName.set(key, [course]);
  }
  return {
    courses, programs, colleges, searchTerms, planIndex, sameName,
    facets: { ...facets, colleges: collegeFacets },
  };
}

type SearchFilters = Pick<CourseCatalogPage, 'q' | 'category' | 'electiveType' | 'department' | 'program' | 'sort' | 'offset'> & { college?: string };
type Directory = ReturnType<typeof openDirectory>;
const nameOrder = new Intl.Collator('zh-CN', { numeric: true });
export type MyPlan = { college: string; program: string };
export const planLabel = ({ college, program }: MyPlan) =>
  [college, program].filter(Boolean).join(' / ');

export function isMyPlan(plan: PlanRef, myPlan: MyPlan | null) {
  if (!myPlan) return false;
  if (myPlan.program) return plan.program === myPlan.program && (!myPlan.college || plan.college === myPlan.college);
  return plan.college === myPlan.college;
}

// The saved plan first, then the same college, then by college and program name.
export function orderPlans(plans: readonly PlanRef[], myPlan: MyPlan | null) {
  const rank = (plan: PlanRef) => isMyPlan(plan, myPlan) ? 0 : plan.college === myPlan?.college ? 1 : 2;
  return [...plans].sort((a, b) => rank(a) - rank(b) ||
    nameOrder.compare(a.college, b.college) || nameOrder.compare(a.program, b.program));
}

// Other listed entries whose name matches after width, case and space normalization.
export function sameNameCourses(directory: Directory, course: Pick<DirectoryCourse, 'id' | 'name'>) {
  return (directory.sameName.get(searchText(course.name)) ?? []).filter((other) => other.id !== course.id);
}

function planCourseIds({ programs, colleges }: Directory, { college, program }: MyPlan) {
  const scoped = college ? colleges.get(college) : programs;
  const members = college || program ? new Set<number>() : null;
  if (members && scoped) {
    for (const [name, years] of scoped) {
      if (program ? name !== program : isMinorProgram(name)) continue;
      const latest = latestPlanYear(years.keys());
      if (latest === undefined) continue;
      for (const id of years.get(latest) ?? []) members.add(id);
    }
  }
  return members;
}

export function searchDirectory(
  directory: Directory,
  filters: SearchFilters,
  limit: number,
  ratings: readonly CourseRating[] = [],
  myPlan: MyPlan | null = null,
) {
  const { courses, searchTerms } = directory;
  const { q, college = '', program, category, department, electiveType, sort, offset } = filters;
  const members = planCourseIds(directory, { college, program });
  const query = prepareCourseQuery(q);
  const term = query.term;
  const moocQuery = term === 'mooc' || term === '网课' || term === '网上mooc';
  const aliases = new Set<string>(aliasCodesForQuery(term));
  const exactAliases = new Set<string>(courseAliases.filter((row) => row.alias === term).map((row) => row.code));
  const scores = term ? new Map<number, number>() : null;
  const matched = courses.filter((course) => {
    if (
      (members && !members.has(course.id)) ||
      (category && course.category !== (category === 'unknown' ? null : category)) ||
      (department && course.department !== department) ||
      (electiveType && course.electiveType !== (electiveType === 'unknown' ? null : electiveType))
    )
      return false;
    if (!term) return true;
    const score =
      moocQuery && course.isMooc
        ? 0
        : scoreCourseMatch(query, searchTerms.get(course.id)!, {
            code: course.code,
            aliasCodes: aliases,
            exactAliasCodes: exactAliases,
          });
    if (score === null) return false;
    scores!.set(course.id, score);
    return true;
  });
  const byId = new Map(ratings.map(([id, average, reviewCount]) => [id, { average, reviewCount }]));
  const average = (course: DirectoryCourse) => byId.get(course.id)?.average ?? -1;
  const count = (course: DirectoryCourse) => byId.get(course.id)?.reviewCount ?? 0;
  if (sort === 'default' && term) {
    const preferred = myPlan ? planCourseIds(directory, myPlan) : null;
    const relevance = (course: DirectoryCourse) => scores!.get(course.id) ?? 9;
    matched.sort((a, b) => relevance(a) - relevance(b) ||
      Number(preferred?.has(b.id) ?? false) - Number(preferred?.has(a.id) ?? false) ||
      count(b) - count(a) ||
      Number(directory.planIndex.has(b.id)) - Number(directory.planIndex.has(a.id)) ||
      Number(a.department === '待核实') - Number(b.department === '待核实') ||
      searchTerms.get(a.id)!.name.length - searchTerms.get(b.id)!.name.length || a.id - b.id);
  }
  if (sort === 'default' && !term && !members) {
    // Lead the open catalog with entries that carry a code and a known teaching unit.
    const incomplete = (course: DirectoryCourse) => Number(!course.code || course.department === '待核实');
    matched.sort((a, b) => incomplete(a) - incomplete(b) || a.id - b.id);
  }
  if (sort === 'name') matched.sort((a, b) => nameOrder.compare(a.name, b.name) || a.id - b.id);
  if (sort === 'rating') matched.sort((a, b) => average(b) - average(a) || count(b) - count(a) || a.id - b.id);
  if (sort === 'reviews') matched.sort((a, b) => count(b) - count(a) || average(b) - average(a) || a.id - b.id);
  const page: CourseSummary[] = matched.slice(offset, offset + limit).map((course) => ({
    ...course,
    departmentSourceYear: null,
    average: byId.get(course.id)?.average ?? null,
    reviewCount: count(course),
  }));
  return { courses: page, total: matched.length, hasMore: offset + limit < matched.length };
}
