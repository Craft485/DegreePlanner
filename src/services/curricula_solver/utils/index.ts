import type { Course, CourseLookupTable, DegreePlan } from "@/services/types";

export type CourseWithLocksArray = Array<
  Omit<Course, "semesterLock"> & { semesterLock: number[] }
>;

// TODO: Question about data model:
// How does the semester prop get updated? Technically its emergent behavior but it could be nice to not have to run a find every time I need the semester number (not index)

/**
 * Ensure courses with relative locks are in the correct semester
 *
 * Modifies program in place, returns reference to given program
 */
export function updateRelativeCourseLocks(program: DegreePlan): DegreePlan {
  // Loop backwards through the semesters and courses to find any relative locks that are not in the right place
  // going backwards means we can safely modify the array as we go since we part that gets re-indexed is the part we already looked at
  for (let sI = program.semesters.length - 1; sI >= 0; sI--) {
    const semester = program.semesters[sI];
    for (let cI = semester.length - 1; cI >= 0; cI--) {
      const course = semester[cI];
      if (Array.isArray(course.semesterLock)) {
        const currentRelativeIndex = sI - program.semesters.length;
        if (!course.semesterLock.includes(currentRelativeIndex)) {
          // biome-ignore lint/style/noNonNullAssertion: Assume the semester exists
          program.semesters.at(Math.min(...course.semesterLock))!.push(course);
          semester.splice(cI, 1);
        }
      }
    }
  }

  return program;
}

/** Grab course codes in ascending order based on their number (101, 102, 103, ...) */
export function getCourseCodesSortedByNumber(
  courses: CourseLookupTable | Course[] | string[],
) {
  if (!Array.isArray(courses)) {
    courses = Object.keys(courses);
  } else if (!(courses.length === 0 || typeof courses[0] === "string")) {
    courses = (courses as Course[]).map((course) => course.courseCode);
  }

  return (courses as string[]).toSorted(
    (a, b) => +(/\d+/.exec(a) ?? [0])[0] - +(/\d+/.exec(b) ?? [0])[0],
  );
}

/**
 * For a given course, gather all linked coreqs (immediate and distant)
 * @param source Course to start gathering coreqs from
 * @param courses flat list of courses in the plan
 * @param result optional argument for an array ref to store the resulting list, this should ALWAYS be an empty array if provided
 * @returns a list of coreqs
 */
export function getAllCoReqsLinkedToCourse(
  source: Course,
  courses: Course[],
  result: Course[] = [],
) {
  const nextLayer: Course[] = [];
  for (const coreq of source.coReqs) {
    // Don't pick up a course we have already accounted for
    const alreadyCounted = result.some((c) => c.courseCode === coreq);
    if (alreadyCounted) {
      continue;
    }
    const linkedCourse = courses.find((c) => c.courseCode === coreq);
    if (!linkedCourse) {
      continue;
    }
    nextLayer.push(linkedCourse);
  }

  const isOriginalSource = result.length === 0;
  result.push(...nextLayer);

  // Recurse over each new dep so that we can pick up any additional coreqs
  for (const dependency of nextLayer) {
    result = getAllCoReqsLinkedToCourse(dependency, courses, result);
  }

  // Prevent the original source from being counted as a coreq of itself
  if (!isOriginalSource) {
    result = result.filter((c) => c.courseCode !== source.courseCode);
  }

  return result;
}

export function courseListToLookupTable(courseList: Course[]) {
  const result = {} as CourseLookupTable;
  for (const course of courseList) {
    result[course.courseCode] = course;
  }
  return result;
}
