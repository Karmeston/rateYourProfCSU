import { useEffect, useMemo, useState } from 'react';
import snapshotUrl from '../data/course-data/public-directory.json?url';
import type { CourseCatalog, CourseCatalogPage } from '../shared/catalog';
import {
  latestPlanYear,
  openDirectory,
  searchDirectory,
  type CourseRating,
  type DirectoryCourse,
  type DirectorySnapshot,
  type MyPlan,
  type PlanRef,
  sameNameCourses,
} from '../shared/course-directory';
import { pageSize, type CatalogRoute } from './routing';
import { useData } from './use-data';

// Development can use a small or empty local D1 without pointing at production course IDs.
export const staticDirectoryEnabled = import.meta.env.MODE !== 'local-d1';
let ratingsStale = false;
export function invalidateCourseRatings() {
  ratingsStale = true;
}
function nextRatingsCache(): RequestCache {
  if (!ratingsStale) return 'default';
  ratingsStale = false;
  return 'no-store';
}

function localCatalogUrl(route: CatalogRoute, plans: CourseCatalog['facets']['programs'] | undefined) {
  if (route.program && !plans) return null;
  const params = new URLSearchParams({
    view: 'results',
    limit: String(pageSize),
    offset: String(route.offset),
    q: route.q,
    sort: route.sort,
  });
  for (const key of ['category', 'electiveType', 'department', 'program'] as const)
    if (route[key]) params.set(key, route[key]);
  const plan = plans?.find(({ name }) => name === route.program);
  const year = latestPlanYear(plan?.years ?? []);
  if (year !== undefined) params.set('planYear', year === null ? 'unknown' : String(year));
  return `/api/courses?${params}`;
}

export function useDirectory(route: CatalogRoute, myPlan: MyPlan | null = null) {
  const [directory, setDirectory] = useState<LoadedDirectory | undefined>(() => cachedDirectory);
  const [failed, setFailed] = useState(false);
  const [attempt, retrySnapshot] = useState(0);
  useEffect(() => {
    if (!staticDirectoryEnabled || directory) return;
    let active = true;
    void loadDirectory().then(
      value => { if (active) setDirectory(value); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [attempt, directory]);
  const localFacets = useData<CourseCatalog['facets']>(
    staticDirectoryEnabled ? null : '/api/courses/facets', 'default',
  );
  const local = useData<CourseCatalogPage>(
    staticDirectoryEnabled ? null : localCatalogUrl(route, localFacets.data?.programs), 'default',
  );
  const localPlansError = route.program ? localFacets.error : undefined;
  const [ratingsCache] = useState<RequestCache>(nextRatingsCache);
  const ratings = useData<{ ratings: CourseRating[] }>(
    staticDirectoryEnabled ? '/api/courses/ratings' : null, ratingsCache,
  );
  const results = useMemo(
    () => directory && searchDirectory(directory, route, pageSize, ratings.data?.ratings, myPlan),
    [directory, route, ratings.data, myPlan],
  );

  return {
    data: staticDirectoryEnabled ? results : local.data,
    facets: staticDirectoryEnabled ? directory?.facets : localFacets.data,
    planIndex: staticDirectoryEnabled ? directory?.planIndex : undefined,
    error: staticDirectoryEnabled
      ? (failed ? '课程目录加载失败，请重试。' : undefined)
      : localPlansError ?? local.error,
    retry: staticDirectoryEnabled ? () => { setFailed(false); retrySnapshot(n => n + 1); } : localPlansError ? localFacets.retry : local.retry,
    showRatings: !staticDirectoryEnabled || !!ratings.data,
    ratingsLoading: staticDirectoryEnabled && !ratings.data && !ratings.error,
    ratingsError: ratings.error,
    retryRatings: ratings.retry,
  };
}

type LoadedDirectory = ReturnType<typeof openDirectory> & { byId: Map<number, DirectoryCourse> };
// One parsed copy per page load; the hashed snapshot itself comes from the browser cache.
let cachedDirectory: LoadedDirectory | undefined;
let loadedDirectory: Promise<LoadedDirectory> | undefined;
function loadDirectory() {
  if (loadedDirectory) return loadedDirectory;
  loadedDirectory = fetch(snapshotUrl, { signal: AbortSignal.timeout(20000) })
    .then((response) => {
      if (!response.ok) throw new Error('Directory unavailable');
      return response.json() as Promise<DirectorySnapshot>;
    })
    .then((snapshot) => {
      const directory = openDirectory(snapshot);
      cachedDirectory = { ...directory, byId: new Map(directory.courses.map((course) => [course.id, course])) };
      return cachedDirectory;
    });
  loadedDirectory.catch(() => {
    loadedDirectory = undefined;
  });
  return loadedDirectory;
}

export type CourseRelations = {
  plans: PlanRef[];
  sameName: { course: DirectoryCourse; plans: PlanRef[] }[];
};
// Plans and same-name entries for any listed course, electives included.
// undefined: loading or unavailable (static directory off, course not listed, snapshot failed).
export function useCourseRelations(id: number | undefined): CourseRelations | undefined {
  const [state, setState] = useState<{ id: number; relations: CourseRelations | undefined }>();
  useEffect(() => {
    if (!staticDirectoryEnabled || id === undefined) return;
    let active = true;
    void loadDirectory().then((directory) => {
      const course = directory.byId.get(id);
      const plansOf = (courseId: number) => directory.planIndex.get(courseId) ?? [];
      return course && {
        plans: plansOf(id),
        sameName: sameNameCourses(directory, course)
          .map((other) => ({ course: other, plans: plansOf(other.id) }))
          // Entries in current plans are the likelier match, so they come first.
          .sort((a, b) => Number(!a.plans.length) - Number(!b.plans.length) || a.course.id - b.course.id),
      };
    }, () => undefined).then((relations) => {
      if (active) setState({ id, relations });
    });
    return () => {
      active = false;
    };
  }, [id]);
  return state && state.id === id ? state.relations : undefined;
}

// Course details without elective guidance come from the static directory, saving an API call.
// undefined: still loading; null: use the API (not listed here, elective, or snapshot failed).
export function useDirectoryCourse(id: string): DirectoryCourse | null | undefined {
  const [state, setState] = useState<{ id: string; course: DirectoryCourse | null }>();
  useEffect(() => {
    if (!staticDirectoryEnabled) return;
    let active = true;
    void loadDirectory()
      .then((directory) => directory.byId.get(Number(id)) ?? null, () => null)
      .then((course) => {
        if (active) setState({ id, course: course?.category === 'elective' ? null : course });
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (!staticDirectoryEnabled) return null;
  return state?.id === id ? state.course : undefined;
}
