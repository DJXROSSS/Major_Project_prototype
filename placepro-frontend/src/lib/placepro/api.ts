import type { AppUser, Assessment, AuditLog, Batch, Company, EvaluationDomain, MatchResult, Role, SessionUser, Skill, Student, TrainerFeedback } from "@/types";
import { logger } from "@/lib/logger";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000/api/v1").replace(/\/$/, "");

export type ApiErrorDetail = { field?: string; message: string; section?: string; count?: number; batchId?: string };

export class ApiError extends Error {
  /**
   * Create an API error with its HTTP status and structured validation details.
   */
  constructor(message: string, public status: number, public details: ApiErrorDetail[] = []) {
    super(message);
  }
}

/**
 * Convert an API error response into a consistent client-side error.
 * Missing messages and malformed detail arrays receive safe defaults.
 */
function responseError(body: { error?: { message?: string; details?: ApiErrorDetail[] } } | null, status: number) {
  const details = Array.isArray(body?.error?.details) ? body.error.details : [];
  return new ApiError(body?.error?.message ?? "Request failed", status, details);
}

/**
 * Send a cookie-authenticated request, normalize non-2xx responses to ApiError,
 * and return the parsed JSON body (or undefined for 204 responses).
 * Failures are logged unless the caller's AbortSignal was intentionally triggered.
 */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = init.method ?? "GET";
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      credentials: "include",
      ...init,
      headers: { ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...init.headers },
    });
    if (response.status === 204) return undefined as T;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw responseError(body, response.status);
    return body as T;
  } catch (error) {
    if (!init.signal?.aborted) logger.error("api.request_failed", error, { method, path, status: error instanceof ApiError ? error.status : undefined });
    throw error;
  }
}

/**
 * Upload a registration file with XMLHttpRequest so the import store can report
 * byte progress and switch from uploading to validating when transfer completes.
 * Cookie credentials and API error handling match request(); network and abort
 * failures reject so the store can move the task to its retryable error state.
 */
function uploadRegistrationPreview(path: string, form: FormData, onProgress: (progress: number | "uploaded") => void) {
  return new Promise<RegistrationImportResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.floor(event.loaded / event.total * 100));
    });
    xhr.upload.addEventListener("load", () => onProgress("uploaded"));
    xhr.open("POST", `${API_BASE}${path}`);
    xhr.withCredentials = true;
    xhr.responseType = "json";
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) reject(responseError(xhr.response, xhr.status));
      else if (!xhr.response) reject(new Error("The upload response could not be read."));
      else resolve(xhr.response);
    };
    xhr.onerror = () => reject(new Error("Upload connection failed. Try again."));
    xhr.onabort = () => reject(new Error("Upload interrupted. Try again."));
    xhr.send(form);
  });
}

/**
 * Construct request options with an optional JSON-encoded body.
 */
const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });
/**
 * Extract items from either a paginated response or an already-unwrapped array.
 */
const pageItems = <T>(value: { items: T[] } | T[]) => Array.isArray(value) ? value : value.items;

export type Paginated<T> = { items: T[]; page: number; pageSize: number; total: number };

export type BatchStats = {
  batchId: string;
  studentCount: number;
  prCount: number;
  nprCount: number;
  averageCgpa: number;
  domains: { label: string; value: number }[];
  top: Student[];
  sectionCounts: { section: string; count: number }[];
};

export type DashboardData = {
  role: "admin" | "trainer" | "student";
  totalStudents?: number;
  prCount?: number;
  nprCount?: number;
  averageScore?: number;
  domainAverages?: Record<string, number>;
  topPerformers?: Student[];
  attentionList?: Student[];
  userCounts?: { role: string; status: string; count: number }[];
  batchReadiness?: { batch: string; total: number; pr_count: number; npr_count: number }[];
  recentAuditLogs?: AuditLog[];
};

export type StudentAssessment = {
  assessmentId: string;
  name: string;
  type: Assessment["type"];
  date: string;
  marks: number;
  maxMarks: number;
  percentage: number;
};

export type ProfilePlatform = "GITHUB";

export type GithubCalendar = {
  from: string; to: string; totalContributions: number; includesSharedPrivateCounts: boolean;
  currentStreak: number; currentStreakAtLeast: boolean; longestStreak: number;
  days: { date: string; count: number; level: number }[];
};
export type GithubStatisticsResponse = {
  profile: {
    username: string; profileUrl: string; avatarUrl: string;
    publicRepositories: number; followers: number;
    languages: { name: string; repositories: number }[];
    sampledRepositoryCount: number; repositorySampleLimit: number;
    calendar: GithubCalendar | null; calendarUnavailable: string | null; calendarErrorCode?: string | null;
  } | null;
  fetchedAt?: string; stale?: boolean; verificationStatus?: string;
};

export type ProfileChallenge = {
  token: string;
  instructions: string;
  expiresInMinutes: number;
};

export type StudentCodingProfile = {
  id: string;
  platform: ProfilePlatform;
  username: string;
  profileUrl: string;
  verificationMethod: string;
  verificationStatus: "PENDING" | "VERIFIED" | "EXPIRED" | "REJECTED";
  verifiedAt: string | null;
  lastFetchedAt: string | null;
  latestSnapshot: {
    id: string;
    status: "SUCCESS" | "PARTIAL" | "FAILED";
    metrics: Record<string, unknown> | null;
    error: { code: string; message: string } | null;
    fetchedAt: string;
  } | null;
};

export type ProfileSyncResult = {
  snapshotId: string;
  fetchedAt: string;
  status: "SUCCESS";
  metrics: Record<string, unknown>;
};

export type StudentProject = {
  id: string;
  name: string;
  description: string | null;
  repositoryUrl: string;
  liveDemoUrl: string | null;
  isFork: boolean | null;
  readmePresent: boolean | null;
  hasTests: boolean | null;
  hasDocker: boolean | null;
  hasCi: boolean | null;
  originalRepoOwner: string | null;
  ownershipStatus: "PENDING" | "VERIFIED" | "NEEDS_REVIEW" | "REJECTED";
  lastSyncedAt: string | null;
  reviewStatus: "DRAFT" | "SUBMITTED" | "APPROVED";
  vivaCompleted: boolean;
  ownershipConfirmed: boolean;
  score: {
    automatic: number | null;
    trainer: number | null;
    final: number | null;
    formulaVersion: string;
    breakdown: Record<string, unknown>;
    computedAt: string;
  } | null;
  scoreHistory: {
    automatic: number | null;
    trainer: number | null;
    final: number | null;
    formulaVersion: string;
    computedAt: string;
  }[];
};

/**
 * Serialize defined, nonempty query parameters with a leading question mark.
 */
const qs = (params: Record<string, string | number | boolean | undefined>) => {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") sp.set(key, String(value));
  });
  const s = sp.toString();
  return s ? `?${s}` : "";
};

export type ImportPreview = {
  importId: string;
  fileName?: string;
  rowCount?: number;
  columnCount?: number;
  headers?: string[];
  sampleRows?: string[][];
  issues?: unknown[];
};

export const api = {
  /**
   * Fetch the registration import template for the requested account type.
   */
  registrationTemplate: (kind: "students" | "trainers") => request<{ fileName: string; contentBase64: string }>(`/users/imports/${kind}/template`),
  /**
   * Upload a registration file for validation and report upload progress.
   */
  previewRegistrationImport: (kind: "students" | "trainers", form: FormData, onProgress: (progress: number | "uploaded") => void) =>
    uploadRegistrationPreview(`/users/imports/${kind}/preview`, form, onProgress),
  /**
   * Confirm a registration import using the requested mode and chunk size.
   */
  confirmRegistrationImport: (kind: "students" | "trainers", importId: string, mode: "valid-only" | "strict", chunkSize: number) => request<RegistrationImportResult>(`/users/imports/${kind}/confirm`, json("POST", { importId, mode, chunkSize })),
  /**
   * Register student through the API.
   */
  registerStudent: (payload: { name: string; email: string; mobileNumber: string; rollNumber: string; academicBatchId: string; section: string; cgpa?: number }) => request<{ studentId: string; userId: string }>("/students", json("POST", payload)),
  /**
   * Register trainer through the API.
   */
  registerTrainer: (payload: { name: string; email: string; mobileNumber: string; assignedBatchIds: string[] }) => request<{ userId: string }>("/users/trainers", json("POST", payload)),
  /**
   * Change password through the API.
   */
  changePassword: (currentPassword: string, newPassword: string) => request<{ user: SessionUser }>("/auth/change-password", json("POST", { currentPassword, newPassword })),
  /**
   * Authenticate with an email address and password.
   */
  login: (email: string, password: string) => request<{ user: SessionUser }>("/auth/login", json("POST", { email, password })),
  /**
   * Fetch the current authenticated session user.
   */
  me: () => request<{ user: SessionUser }>("/auth/me"),
  /**
   * End the current authenticated session.
   */
  logout: () => request<void>("/auth/logout", json("POST")),
  /**
   * Fetch the current user’s role-specific dashboard.
   */
  dashboard: () => request<DashboardData>("/dashboard"),
  // Store refreshes use this bounded first-page snapshot for dashboard context;
  // roster screens must use listStudents so filters and pagination cover all records.
  /**
   * Fetch the first 100 students for the shared store's convenience snapshot.
   */
  students: () => request<Paginated<Student>>("/students?page=1&pageSize=100"),
  /**
   * List students through the API.
   */
  listStudents: (p: { batchId?: string; page?: number; pageSize?: number; q?: string; section?: string; prStatus?: string; domainId?: string; projectFilter?: string; sort?: string }, signal?: AbortSignal) =>
    request<Paginated<Student>>(`/students${qs(p)}`, { signal }),
  /**
   * Fetch student through the API.
   */
  student: (id: string) => request<Student>(`/students/${id}`),
  /**
   * Update student through the API.
   */
  updateStudent: (id: string, payload: { name?: string; email?: string; mobileNumber?: string; section?: string; cgpa?: number }) =>
    request<Student>(`/students/${encodeURIComponent(id)}`, json("PATCH", payload)),
  /**
   * Reset student password through the API.
   */
  resetStudentPassword: (id: string) => request<void>(`/students/${encodeURIComponent(id)}/reset-password`, { method: "POST" }),
  /**
   * Unassign student section through the API.
   */
  unassignStudentSection: (id: string) => request<Student>(`/students/${encodeURIComponent(id)}/section`, { method: "DELETE" }),
  /**
   * Fetch student github statistics through the API.
   */
  studentGithubStatistics: (id: string) => request<GithubStatisticsResponse>(`/students/${encodeURIComponent(id)}/github-statistics`),
  /**
   * Fetch student assessments through the API.
   */
  studentAssessments: (id: string) => request<Paginated<StudentAssessment>>(`/students/${id}/assessments`),
  /**
   * Fetch student feedback through the API.
   */
  studentFeedback: (id: string) => request<TrainerFeedback[]>(`/students/${id}/feedback`),
  /**
   * Fetch the current student’s profile.
   */
  myStudent: () => request<Student>("/me/student"),
  /**
   * Fetch the current user’s coding profiles through the API.
   */
  myCodingProfiles: async () => (await request<{ items: StudentCodingProfile[] }>("/me/profiles")).items,
  /**
   * Add my coding profile through the API.
   */
  addMyCodingProfile: (payload: { platform: ProfilePlatform; username: string }) =>
    request<{ id: string; challenge: ProfileChallenge }>("/me/profiles", json("POST", payload)),
  /**
   * Update my coding profile through the API.
   */
  updateMyCodingProfile: (id: string, username: string) =>
    request<{ id: string; username: string; challenge: ProfileChallenge }>(
      `/me/profiles/${encodeURIComponent(id)}`,
      json("PATCH", { username }),
    ),
  /**
   * Delete my coding profile through the API.
   */
  deleteMyCodingProfile: (id: string) =>
    request<void>(`/me/profiles/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /**
   * Verify my coding profile through the API.
   */
  verifyMyCodingProfile: (id: string) =>
    request<{ id: string; verificationStatus: "VERIFIED" }>(
      `/me/profiles/${encodeURIComponent(id)}/verify`,
      json("POST"),
    ),
  /**
   * Synchronize my coding profile through the API.
   */
  syncMyCodingProfile: (id: string) =>
    request<ProfileSyncResult>(`/me/profiles/${encodeURIComponent(id)}/sync`, json("POST")),
  /**
   * Fetch the current user’s projects through the API.
   */
  myProjects: async () => (await request<{ items: StudentProject[] }>("/me/projects")).items,
  /**
   * Add my project through the API.
   */
  addMyProject: (payload: { repositoryUrl: string; name?: string; description?: string; liveDemoUrl?: string }) =>
    request<{ id: string; ownershipStatus: StudentProject["ownershipStatus"]; automaticScore: number }>(
      "/me/projects",
      json("POST", payload),
    ),
  /**
   * Fetch student projects through the API.
   */
  studentProjects: async (studentId: string) =>
    (await request<{ items: StudentProject[] }>(`/students/${encodeURIComponent(studentId)}/projects`)).items,
  /**
   * Review student project through the API.
   */
  reviewStudentProject: (
    studentId: string,
    projectId: string,
    payload: { trainerScore: number; ownershipConfirmed: boolean; vivaCompleted: boolean; rubricScores?: Record<string, unknown> },
  ) =>
    request<{
      projectId: string;
      reviewId: string;
      automaticScore: number;
      trainerScore: number;
      finalScore: number;
      formulaVersion: string;
      reviewedAt: string;
    }>(
      `/students/${encodeURIComponent(studentId)}/projects/${encodeURIComponent(projectId)}/reviews`,
      json("POST", payload),
    ),
  /**
   * Fetch the current user’s assessments through the API.
   */
  myAssessments: () => request<Paginated<StudentAssessment>>("/me/assessments"),
  /**
   * Fetch the current user’s feedback through the API.
   */
  myFeedback: () => request<TrainerFeedback[]>("/me/feedback"),
  /**
   * Fetch assessments through the API.
   */
  assessments: async () => pageItems(await request<{ items: Assessment[] }>("/assessments?pageSize=100")),
  /**
   * Fetch assessment through the API.
   */
  assessment: (id: string) => request<Assessment>(`/assessments/${id}`),
  /**
   * Review assessment through the API.
   */
  reviewAssessment: (id: string) => request<Assessment>(`/assessments/${id}`, json("PATCH", { reviewed: true })),
  /**
   * Roll back assessment through the API.
   */
  rollbackAssessment: (id: string) => request<{ id: string; rolledBack: boolean }>(`/assessments/${id}/rollback`, json("POST", {})),
  /**
   * Upload an assessment spreadsheet for validation and preview.
   */
  previewImport: (form: FormData) => request<ImportPreview>("/assessment-imports/preview", { method: "POST", body: form }),
  /**
   * Confirm an assessment import with the supplied mapping.
   */
  confirmImport: (id: string, payload: unknown) => request<Assessment>(`/assessment-imports/${id}/confirm`, json("POST", payload)),
  /**
   * Fetch companies through the API.
   */
  companies: async () => pageItems(await request<{ items: Company[] }>("/companies?pageSize=100")),
  /**
   * Fetch company through the API.
   */
  company: (id: string) => request<Company>(`/companies/${id}`),
  /**
   * Create company through the API.
   */
  createCompany: (payload: Omit<Company, "id"> | Company) => request<Company>("/companies", json("POST", payload)),
  /**
   * Update company through the API.
   */
  updateCompany: (id: string, payload: Partial<Company>) => request<Company>(`/companies/${id}`, json("PATCH", payload)),
  /**
   * Delete company through the API.
   */
  deleteCompany: (id: string) => request<void>(`/companies/${id}`, { method: "DELETE" }),
  /**
   * Request a CSV export of the selected company shortlist.
   */
  exportCompanyShortlist: (id: string, payload: unknown) =>
    request<{ csv: string; fileName: string; rowCount: number }>(`/companies/${id}/shortlist-export`, json("POST", payload)),
  /**
   * Evaluate students against the selected company’s matching criteria.
   */
  companyMatches: (id: string, payload: unknown) =>
    request<{ items: MatchResult[]; page: number; pageSize: number; total: number; company: Company; requiresBatchConfiguration: boolean; matchingVersion: string }>(`/companies/${id}/matches`, json("POST", payload)),
  /**
   * List users through the API.
   */
  listUsers: (params: { q?: string; role?: Role; status?: "active" | "inactive"; page?: number; pageSize?: number } = {}) =>
    request<Paginated<AppUser>>("/users" + qs(params)),
  /**
   * Fetch users through the API.
   */
  users: async (params: { q?: string; role?: Role; status?: "active" | "inactive"; page?: number; pageSize?: number } = {}) =>
    pageItems(await request<Paginated<AppUser>>("/users" + qs({ pageSize: 100, ...params }))),
  /**
   * Create user through the API.
   */
  createUser: (payload: Partial<AppUser>) => request<AppUser>("/users", json("POST", payload)),
  /**
   * Update user through the API.
   */
  updateUser: (id: string, payload: Partial<AppUser>) => request<AppUser>(`/users/${id}`, json("PATCH", payload)),
  /**
   * Fetch batches through the API.
   */
  batches: () => request<Batch[]>("/batches"),
  // Filtered batch list (spec allows an array or a paginated body, so normalise to an array).
  /**
   * List batches through the API.
   */
  listBatches: async (p: { status?: "active" | "archived" } = {}) =>
    pageItems(await request<Batch[] | { items: Batch[] }>(`/batches${qs(p)}`)),
  /**
   * Create batch through the API.
   */
  createBatch: (payload: Omit<Batch, "id" | "studentCount" | "trainers"> | Batch) => request<Batch>("/batches", json("POST", payload)),
  /**
   * Update batch through the API.
   */
  updateBatch: (id: string, payload: Partial<Batch>) => request<Batch>(`/batches/${id}`, json("PATCH", payload)),
  /**
   * Fetch batch stats through the API.
   */
  batchStats: (id: string) => request<BatchStats>(`/batches/${id}/stats`),
  /**
   * Archive batch through the API.
   */
  archiveBatch: (id: string) => request<Batch>(`/batches/${id}/archive`, json("POST")),
  /**
   * Restore batch through the API.
   */
  restoreBatch: (id: string) => request<Batch>(`/batches/${id}/restore`, json("POST")),
  /**
   * Resolve trainer assignment through the API.
   */
  resolveTrainerAssignment: (id: string, payload: { missingTrainerId: string; action: "remove" | "replace"; replacementTrainerId?: string }) =>
    request<Batch>(`/batches/${id}/trainer-assignments/resolve`, json("POST", payload)),
  /**
   * Fetch the current subject-column visibility preferences.
   */
  subjectColumns: () => request<{ columns: Record<string, boolean> | null }>("/me/subject-columns"),
  /**
   * Save the current subject-column visibility preferences.
   */
  saveSubjectColumns: (payload: { columns?: Record<string, boolean>; reset?: boolean }) => request<{ columns: Record<string, boolean> | null }>("/me/subject-columns", json("PATCH", payload)),
  /**
   * Fetch domains through the API.
   */
  domains: () => request<EvaluationDomain[]>("/domains"),
  /**
   * Create domain through the API.
   */
  createDomain: (payload: Omit<EvaluationDomain, "id" | "parameterCount">) => request<EvaluationDomain>("/domains", json("POST", payload)),
  /**
   * Update domain through the API.
   */
  updateDomain: (id: string, payload: Partial<Omit<EvaluationDomain, "id" | "parameterCount">>) => request<EvaluationDomain>(`/domains/${encodeURIComponent(id)}`, json("PATCH", payload)),
  /**
   * Delete domain through the API.
   */
  deleteDomain: (id: string) => request<void>(`/domains/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /**
   * Fetch skills through the API.
   */
  skills: () => request<Skill[]>("/skills"),
  // Filtered skill list (e.g. active only).
  /**
   * List skills through the API.
   */
  listSkills: async (p: { q?: string; domain?: string; active?: boolean } = {}) =>
    pageItems(await request<Skill[] | { items: Skill[] }>(`/skills${qs(p)}`)),
  /**
   * Create skill through the API.
   */
  createSkill: (payload: Omit<Skill, "id"> | Skill) => request<Skill>("/skills", json("POST", payload)),
  /**
   * Update skill through the API.
   */
  updateSkill: (id: string, payload: Partial<Skill>) => request<Skill>(`/skills/${id}`, json("PATCH", payload)),
  /**
   * Delete skill through the API.
   */
  deleteSkill: (id: string) => request<void>(`/skills/${id}`, { method: "DELETE" }),
  /**
   * Fetch audit logs through the API.
   */
  auditLogs: async (p: { q?: string; module?: string; status?: string; page?: number; pageSize?: number } = {}) => {
    const response = await request<Paginated<Omit<AuditLog, "user"> & { actor: string; metadata?: Record<string, unknown> }>>(
      `/audit-logs${qs({ pageSize: 100, ...p })}`
    );
    return {
      ...response,
      items: response.items.map((log) => ({
        ...log,
        user: log.actor || (log as { user?: string }).user || "System",
        record: log.record ?? (log.metadata ? JSON.stringify(log.metadata) : ""),
      })),
    };
  },
  /**
   * Fetch student verification requests through the API.
   */
  studentVerificationRequests: () => request<StudentVerificationRequest[]>("/import-student-reviews"),
  /**
   * Approve student verification through the API.
   */
  approveStudentVerification: (id: string, payload: { name: string; email: string; branch?: string; section?: string }) =>
    request<unknown>(`/import-student-reviews/${id}/approve`, json("POST", payload)),
  /**
   * Reject student verification through the API.
   */
  rejectStudentVerification: (id: string, reason: string) =>
    request<void>(`/import-student-reviews/${id}`, json("DELETE", { reason })),
};

export type StudentVerificationRequest = {
  id: string;
  rollNumber: string;
  rowNumber: number;
  batchName: string;
  assessmentName: string;
  fileName: string;
  rawRow: Record<string, unknown>;
  status: "PENDING" | "APPROVED" | "REJECTED";
};

export type RegistrationImportResult = {
  importId: string;
  confirmed?: boolean;
  rows: { rowNumber: number; submitted: Record<string,string>; status: string; message: string; linksExistingStudent?: boolean }[];
  fileName?: string;
  mode?: "valid-only" | "strict";
  summary?: { total: number; valid: number; invalid: number; alreadyExists: number; duplicates?: number };
  imported?: number;
  skipped?: number;
  failed?: number;
  chunkSize?: number;
  processingRows?: number;
  totalChunks?: number;
  errorReport: string;
};
