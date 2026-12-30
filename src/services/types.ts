import type { Block } from "./curricula_solver/utils/blocks";

/** A set of opitional attributes denoting special quirks of a course */
interface CourseAttributes {
  /** Denotes a course as being a descendant OR sibling of a relatively locked course */
  implicitRelLock?: boolean;
  /** An emergent property that acts as a short hand for reading what semester a course has been placed in */
  semester?: number;
}

export interface Course {
  _entityType: "COURSE";
  courseCode: string;
  courseName: string;
  credits: number;
  semester: number;
  preReqs: string[];
  coReqs: string[];
  postReqs: string[];
  semesterLock: number[] | undefined;
  attributes?: CourseAttributes;
}

export interface CourseLookupTable {
  [courseCode: string]: Course;
}

interface ComplexityMetrics {
  delayFactor: number;
  blockingFactor: number;
  structuralComplexity: number;
}

export interface DegreePlan {
  semesters: Course[][];
  totalCredits: number;
  metrics?: ComplexityMetrics;
}

export interface Program {
  ProgramStack: string;
  ProgramTitle: string;
  DegreeCode: string;
}

export type SchedulableEntity = Block | Course;
