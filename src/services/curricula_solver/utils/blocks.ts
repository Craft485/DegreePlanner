import { DEFAULT_SEMESTER_CREDIT_CAP } from "@/services/curricula_solver/defaults";
import type { Course, DegreePlan } from "@/services/types";
import { getCoursePath } from "@/utils";
import { courseListToLookupTable, getAllCoReqsLinkedToCourse } from ".";
import { TopologicalSort } from "./topo_sort";

export interface Block {
  _entityType: "BLOCK";
  preReqs: string[];
  postReqs: string[];
  courses: Course[];
}

export const FLAGS = {
  /** The course/block has a prereq that cannot be found in the current plan */
  MISSING_PREREQ_FLAG: "MISSING_PREREQ",
  /** The course/block cannot fit into the current plan because it would require more semesters than are currently in place */
  SEMESTER_OVERFLOW_FLAG: "SEMESTER_OVERFLOW",
  /** The course/block cannot fit into the current plan because there is not enough space between its latest prereq and earliest postreq */
  MISSING_GAP_FOR_BLOCK_FLAG: "MISSING_GAP_FOR_BLOCK",
  /** The course/block, if placed, would cause at least one semester to be over the max credit hour limit (which is 18 by default) */
  CREDIT_OVERFLOW_FLAG: "CREDIT_OVERFLOW",
} as const;

/**
 * Utility function to determine certain features of a blocks potential placement in a degree plan. Actual placement logic is to be done by the optimizer
 */
export function checkForBlockReadyToBePlaced(plan: DegreePlan, block: Block) {
  // Some of the block's courses may already be in the plan (e.g. locked courses), skip them so they are not counted twice
  const blockCourseCodes = new Set(block.courses.map((c) => c.courseCode));
  const semesterIndexByCourseCode = new Map<string, number>();
  const creditsPerSemester: number[] = [];
  for (const [semesterIndex, semester] of plan.semesters.entries()) {
    let semesterCredits = 0;
    for (const course of semester) {
      if (!blockCourseCodes.has(course.courseCode)) {
        semesterIndexByCourseCode.set(course.courseCode, semesterIndex);
        semesterCredits += course.credits;
      }
    }
    creditsPerSemester.push(semesterCredits);
  }

  // Split the block into layers, where each layer takes up one semester
  // TopologicalSort keeps coreqs in the same layer, and will only return courses since it is only given courses
  const layers = TopologicalSort(block.courses) as Course[][];
  const creditsPerLayer = layers.map((layer) =>
    layer.reduce((total, course) => total + course.credits, 0),
  );

  // Find the range of semesters the first layer could start in based on the prereqs and postreqs already in the plan
  let earliestStart = 0;
  let latestStart = Number.POSITIVE_INFINITY;
  for (const [layerIndex, layer] of layers.entries()) {
    for (const course of layer) {
      for (const prereq of course.preReqs) {
        const prereqIndex = semesterIndexByCourseCode.get(prereq);
        if (prereqIndex !== undefined) {
          earliestStart = Math.max(earliestStart, prereqIndex + 1 - layerIndex);
        }
      }
      for (const postreq of course.postReqs) {
        const postreqIndex = semesterIndexByCourseCode.get(postreq);
        if (postreqIndex !== undefined) {
          latestStart = Math.min(latestStart, postreqIndex - 1 - layerIndex);
        }
      }
    }
  }

  const validStarts: number[] = [];
  const lastValidStart = Math.min(
    latestStart,
    plan.semesters.length - layers.length,
  );
  for (let start = earliestStart; start <= lastValidStart; start++) {
    validStarts.push(start);
  }

  // Typed as a record so that adding to FLAGS without adding a condition here is a type error
  const flagConditions: Record<(typeof FLAGS)[keyof typeof FLAGS], boolean> = {
    [FLAGS.MISSING_PREREQ_FLAG]: block.preReqs.some(
      (prereq) => !semesterIndexByCourseCode.has(prereq),
    ),
    [FLAGS.SEMESTER_OVERFLOW_FLAG]:
      earliestStart + layers.length > plan.semesters.length,
    [FLAGS.MISSING_GAP_FOR_BLOCK_FLAG]: earliestStart > latestStart,
    // Only flagged when the block has somewhere to go and every option goes over the limit
    [FLAGS.CREDIT_OVERFLOW_FLAG]:
      validStarts.length > 0 &&
      validStarts.every((start) =>
        creditsPerLayer.some(
          (layerCredits, layerIndex) =>
            creditsPerSemester[start + layerIndex] + layerCredits >
            DEFAULT_SEMESTER_CREDIT_CAP,
        ),
      ),
  };

  return new Set(Object.values(FLAGS).filter((flag) => flagConditions[flag]));
}

function getBlockContentsBasedOnRelativeCourseLock(
  source: Course,
  courses: Course[],
) {
  if (
    !source.semesterLock?.some((n) => n < 0) &&
    !source.attributes?.implicitRelLock
  ) {
    return [];
  }
  const courseTable = courseListToLookupTable(courses);
  const path = getCoursePath(courses, source);
  // Find all relative locks in path
  const coursesWithRelativeLocks = path.filter((c) =>
    c.semesterLock?.some((n) => n < 0),
  );
  // For each rel lock, get its path based on outedges
  const coursesRelatingToEarliestRelativeLock: Set<string> = new Set();
  for (const course of coursesWithRelativeLocks) {
    coursesRelatingToEarliestRelativeLock.add(course.courseCode);
    const courseSubPath = getCoursePath(courses, course, [], false);
    for (const courseInSubPath of courseSubPath) {
      coursesRelatingToEarliestRelativeLock.add(courseInSubPath.courseCode);
    }
  }

  return Array.from(coursesRelatingToEarliestRelativeLock).map(
    (cc) => courseTable[cc],
  );
}

/**
 * Based on a provided course list, abstract courses into blocks of schedulable entities
 *
 * Courses that have relative locks will be placed into a block along with their postreqs (who by association are also relatively locked)
 *
 * Courses with coreqs will be placed into a block with their complete coreq chain
 *
 * TODO: Electives are to be represented in blocks as well, this will need to be solved at a later date
 *
 * TODO: Data preprocessing is needed to account for implicit relative locks where a course occurs after a relative lock but does not itself have locks
 *
 * TODO: Implement the preprocessing needed to mark implicit locks
 *
 * This utility preserves references to the objects in the passed in course list
 */
export function generateBlocks(courseList: Course[]) {
  const result = [] as Block[];
  const remainingCourses = new Set(courseList.map((c) => c.courseCode));

  for (const course of courseList) {
    // Ensure this course has not already been accounted for
    if (remainingCourses.has(course.courseCode)) {
      remainingCourses.delete(course.courseCode);
      const inEdges: Set<string> = new Set();
      const outEdges: Set<string> = new Set();
      const coursesInBlock: Set<Course> = new Set([course]);
      const newBlock = {
        _entityType: "BLOCK",
        preReqs: [],
        postReqs: [],
        courses: [],
      } as Block;

      // Grab coreqs (if any) attached to the current course
      if (course.coReqs.length > 0) {
        const coreqs = getAllCoReqsLinkedToCourse(course, courseList);
        for (const coreq of coreqs) {
          coursesInBlock.add(coreq);
          // Pickup any relative lock substrees (explicit or implicit) that has been discovered from a coreq
          const relativeOrImplicitBlockContents =
            getBlockContentsBasedOnRelativeCourseLock(coreq, courseList);
          for (const blockContent of relativeOrImplicitBlockContents) {
            coursesInBlock.add(blockContent);
          }
        }
      }

      // Add subtree if course if has a relative or implicit lock
      const blockContents = getBlockContentsBasedOnRelativeCourseLock(
        course,
        courseList,
      );
      for (const blockContent of blockContents) {
        coursesInBlock.add(blockContent);
      }

      newBlock.courses = Array.from(coursesInBlock);
      const lookupTable = courseListToLookupTable(newBlock.courses);
      for (const courseInBlock of coursesInBlock) {
        for (const prereq of courseInBlock.preReqs) {
          if (!lookupTable[prereq]) {
            inEdges.add(prereq);
          }
        }
        for (const postreq of courseInBlock.postReqs) {
          if (!lookupTable[postreq]) {
            outEdges.add(postreq);
          }
        }
      }

      newBlock.preReqs = Array.from(inEdges);
      newBlock.postReqs = Array.from(outEdges);

      for (const courseInBlock of newBlock.courses) {
        remainingCourses.delete(courseInBlock.courseCode);
      }

      result.push(newBlock);
    }
  }

  // Check blocks for overlaps and combine them
  // FIXME: This is acting as a temporary catchall, this utility should be updated so that this isn't needed
  // A single pass is not transitive: a block skipped early in a pass can start overlapping once the current block grows.
  // Repeat passes until one completes with no merges; that pass compared every remaining pair, so no overlaps remain.
  // Terminates because every merge removes at least one block.
  let blocks = result;
  let mergeOccurred: boolean;
  do {
    mergeOccurred = false;
    const cleanedResult = [] as Block[];
    const checkedBlocks = new Set<Block>();
    for (let i = 0; i < blocks.length; i++) {
      const currBlock = blocks[i];
      if (checkedBlocks.has(currBlock)) {
        continue;
      }
      checkedBlocks.add(currBlock);
      let currBlockWasUpdated = false;
      for (let j = 0; j < blocks.length; j++) {
        const candidateBlock = blocks[j];
        if (checkedBlocks.has(candidateBlock)) {
          continue;
        }
        const blocksOverlap = currBlock.courses.some((course) =>
          candidateBlock.courses.some(
            (course2) => course.courseCode === course2.courseCode,
          ),
        );
        if (blocksOverlap) {
          checkedBlocks.add(candidateBlock);
          currBlock.courses = Array.from(
            new Set([...currBlock.courses, ...candidateBlock.courses]),
          );
          currBlockWasUpdated = true;
        }
      }

      if (currBlockWasUpdated) {
        mergeOccurred = true;
        const newInEdges: Set<string> = new Set();
        const newOutEdges: Set<string> = new Set();
        const lookupTable = courseListToLookupTable(currBlock.courses);
        for (const course of currBlock.courses) {
          for (const prereq of course.preReqs) {
            if (!lookupTable[prereq]) {
              newInEdges.add(prereq);
            }
          }
          for (const postreq of course.postReqs) {
            if (!lookupTable[postreq]) {
              newOutEdges.add(postreq);
            }
          }
        }
        currBlock.preReqs = Array.from(newInEdges);
        currBlock.postReqs = Array.from(newOutEdges);
      }

      cleanedResult.push(currBlock);
    }

    blocks = cleanedResult;
  } while (mergeOccurred);

  return blocks;
}
