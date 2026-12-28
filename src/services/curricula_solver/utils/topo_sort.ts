import type { Course } from "@/services/types";
import type { Block } from "./blocks";

type SchedulableEntity = (Block | Course) & {
  courseCode?: string;
  courses?: Course[];
};

/**
 * Implementation of Kahn's Algorithm inspired by {@link https://www.geeksforgeeks.org/dsa/topological-sorting/ | GeeksForGeeks}
 */
export function TopologicalSort(
  courseList: SchedulableEntity[],
  sortLayerCB?: (a: SchedulableEntity, b: SchedulableEntity) => number,
) {
  let remaining = new Set(courseList);
  const placed: Set<SchedulableEntity> = new Set();
  const result = [] as SchedulableEntity[][];

  while (remaining.size > 0) {
    const nextLayer = [] as SchedulableEntity[];
    buildLayer: for (const item of remaining) {
      // If we cannot find any unplaced entities that point at the current item,
      // then add the current item to the current layer
      for (const unplacedEntity of remaining) {
        // Attempt to determine if the item CANNOT be added to the current layer
        // to do this, we must first narrow down if the item is a block or a course
        // TODO: Make the type narrowing here simplier by adding some entity flag to both blocks and courses
        if (
          item?.courseCode &&
          unplacedEntity.postReqs.includes(item.courseCode)
        ) {
          continue buildLayer;
        } else if (Array.isArray(item?.courses)) {
          const coursesInBlock = new Set(item.courses.map((c) => c.courseCode));
          if (unplacedEntity.postReqs.some((s) => coursesInBlock.has(s))) {
            continue buildLayer;
          }
        }
      }

      // None of the unplaced entities are pointing at this item, so it has an indegree of 0
      // add it to the next layer
      nextLayer.push(item);
      placed.add(item);
    }
    // Remove the current layer from the set of remaining entities
    remaining = remaining.difference(placed);
    // Sort the layer if a callback was provided
    if (sortLayerCB) {
      nextLayer.sort(sortLayerCB);
    }
    // ASSUME: Empty layers should not be possible
    result.push(nextLayer);
  }

  return result;
}
