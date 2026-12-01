import type { Page, Role, Route } from "@/types";

const pages: Record<Role, Page[]> = {
  trainer: ["dashboard", "students", "student-profile", "assessments", "import", "matching"],
  admin: ["dashboard", "students", "student-profile", "users", "batches", "skills", "domains", "companies", "audit"],
  student: ["dashboard", "my-performance", "my-feedback", "my-profile", "profile-intelligence"],
};
/**
 * Check whether a page is available to the supplied role.
 * The allowed pages are defined by the local role-to-page mapping.
 */
export function canVisit(role: Role, page: Page) { return pages[role].includes(page); }
/**
 * Build a role-specific page URL, including encoded query parameters when supplied.
 */
export function routeHref(role: Role, page: Page, params?: Record<string, string>) {
  const query = new URLSearchParams(params).toString();
  return `/${role}/${page}${query ? `?${query}` : ""}`;
}
/**
 * Resolve a two-segment path to a page available to the current role.
 * Returns null for malformed paths, mismatched roles, or disallowed pages.
 */
export function resolveRoute(pathname: string, role: Role, params: Record<string, string>): Route | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || parts[0] !== role || !canVisit(role, parts[1] as Page)) return null;
  return { page: parts[1] as Page, params };
}
// Existing action buttons share the App Router mounted by the portal.
let pushRoute: ((href: string) => void) | undefined;
/**
 * Register the router's push function for navigation outside React components.
 */
export function bindNavigation(push: (href: string) => void) { pushRoute = push; }
/**
 * Navigate using the registered router, if one has been bound.
 */
export function pushNavigation(href: string) { pushRoute?.(href); }
