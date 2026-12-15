import { cloneDeep } from "radashi";
import type { Course } from "@/services/types";
import { courseListToLookupTable } from ".";

/**
 * Implementation of Kahn's Algorithm inspired by {@link https://www.geeksforgeeks.org/dsa/topological-sorting/ | GeeksForGeeks}
 */
export function TopologicalSort(
  courseList: Course[],
  sortLayerCB?: (a: Course, b: Course) => number,
) {
  const lookupTable = courseListToLookupTable(courseList);
  let remainingCourseList = cloneDeep(courseList);
  const result = [] as Course[][];

  while (remainingCourseList.length > 0) {
    // Do a pass over the course list to identify courses with indegree of 0
    const nextLayerMap: Map<string, Course> = new Map();
    for (const course of remainingCourseList) {
      if (course.preReqs.length === 0) {
        nextLayerMap.set(course.courseCode, course);
      }
    }

    // Add the next layer, using the original course object (not the copy)
    // TODO: If the current layer is empty, we have likely encountered a cycle and cannot continue. Current data assumptions mean this can't happen, but these assumptions have not been stress tested
    result.push(Array.from(nextLayerMap.keys()).map((key) => lookupTable[key]));

    if (sortLayerCB) {
      result[result.length - 1].sort(sortLayerCB);
    }

    // Drop everything added in the current layer from the list of remaining courses
    remainingCourseList = remainingCourseList.filter(
      (c) => !nextLayerMap.has(c.courseCode),
    );

    // Update indegrees
    const nodesInCurrentLayer = new Set(nextLayerMap.keys());
    for (const course of remainingCourseList) {
      const inEdges = new Set(course.preReqs);
      const edgesToDrop = nodesInCurrentLayer.intersection(inEdges);
      if (edgesToDrop.size > 0) {
        course.preReqs = course.preReqs.filter(
          (edge) => !edgesToDrop.has(edge),
        );
      }
    }
  }

  return result;
}
