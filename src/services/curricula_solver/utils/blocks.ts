import type { Course, DegreePlan } from "@/services/types";
import { getCoursePath } from "@/utils";
import { courseListToLookupTable, getAllCoReqsLinkedToCourse } from ".";
import { TopologicalSort } from "./topo_sort";

export interface Block {
  in: string[];
  out: string[];
  courses: Course[];
}

export const FLAGS = {
  MISSING_PREREQ_FLAG: "MISSING_PREREQ",
  SEMESTER_OVERFLOW_FLAG: "SEMESTER_OVERFLOW",
  MISSING_GAP_FOR_BLOCK_FLAG: "MISSING_GAP_FOR_BLOCK",
} as const;

/**
 * Utility function to determine certain features of a blocks potential placement in a degree plan. Actual placement logic is to be done by the optimizer
 */
export function checkForBlockReadyToBePlaced(plan: DegreePlan, block: Block) {
  const blockPrereqs = new Set(block.in);
  const blockPostreqs = new Set(block.out);
  const flags: Set<(typeof FLAGS)[keyof typeof FLAGS]> = new Set();
  const courseList = plan.semesters.flat();

  // Check that the blocks prereqs are placed
  for (const prereq of block.in) {
    if (!courseList.some((course) => course.courseCode === prereq)) {
      flags.add("MISSING_PREREQ");
      break;
    }
  }

  // Check the minimum number of semesters this block needs
  const topologicalSortOfBlock = TopologicalSort(block.courses);
  const minSemesterSpanOfBlock = topologicalSortOfBlock.length;
  const courseListSortedBySemester = courseList.sort(
    (a, b) => (b.attributes?.semester || 0) - (a.attributes?.semester || 0),
  );
  const latestPrereqOccurance = courseListSortedBySemester.find((c) =>
    blockPrereqs.has(c.courseCode),
  );
  const availableSemesterSpace =
    minSemesterSpanOfBlock - (latestPrereqOccurance?.attributes?.semester || 0);
  if (availableSemesterSpace < minSemesterSpanOfBlock) {
    flags.add("SEMESTER_OVERFLOW");
  }

  const earliestPostreqOccurance = courseListSortedBySemester
    .toReversed()
    .find((c) => blockPostreqs.has(c.courseCode));
  if (
    earliestPostreqOccurance &&
    earliestPostreqOccurance.attributes?.semester !== undefined
  ) {
    const gap =
      earliestPostreqOccurance.attributes.semester -
      (latestPrereqOccurance?.attributes?.semester ?? 1);
    if (gap < minSemesterSpanOfBlock) {
      flags.add("MISSING_GAP_FOR_BLOCK");
    }
  }

  return flags;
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
        in: [],
        out: [],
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

      newBlock.in = Array.from(inEdges);
      newBlock.out = Array.from(outEdges);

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
        currBlock.in = Array.from(newInEdges);
        currBlock.out = Array.from(newOutEdges);
      }

      cleanedResult.push(currBlock);
    }

    blocks = cleanedResult;
  } while (mergeOccurred);

  return blocks;
}
