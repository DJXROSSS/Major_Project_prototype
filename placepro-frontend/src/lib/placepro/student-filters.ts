export const studentFilterKeys = ["batch", "section", "pr", "domain", "project"] as const;
export type StudentFilterKey = typeof studentFilterKeys[number];
export type StudentFilters = Record<StudentFilterKey, string>;
export const emptyStudentFilters: StudentFilters = { batch: "all", section: "all", pr: "all", domain: "all", project: "all" };
/**
 * Read supported student filters from the query string.
 * Missing or empty values default to the unrestricted "all" option.
 */
export function readStudentFilters(search: URLSearchParams): StudentFilters {
  return Object.fromEntries(studentFilterKeys.map(key => [key, search.get(key) || "all"])) as StudentFilters;
}
/**
 * Apply filters to a copy of the current query parameters.
 * Unrestricted filters are removed and pagination is reset.
 */
export function applyStudentFilters(search: URLSearchParams, filters: StudentFilters) {
  const next = new URLSearchParams(search);
  for (const key of studentFilterKeys) {
    if (filters[key] === "all") next.delete(key); else next.set(key, filters[key]);
  }
  next.delete("page");
  return next;
}
