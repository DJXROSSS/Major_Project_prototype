import type { Skill, Student } from "@/types";

const KNOWN_SKILL_NAMES: Record<string, string> = {
  dsa: "DSA", dbms: "DBMS", os: "Operating Systems", cn: "Computer Networks", oops: "OOPS",
  java: "Java", springboot: "Spring Boot", spring_boot: "Spring Boot", comm: "Communication",
  sysdesign: "System Design", aptitude: "Aptitude",
};

/**
 * Find a skill by identifier, numeric identifier, or case-insensitive name.
 */
export const findSkill = (skills: Skill[] = [], id: string): Skill | undefined => {
  if (!id) return undefined;
  const normalizedId = String(id).toLowerCase().trim();
  return skills.find(
    (skill) =>
      skill.id === id ||
      skill.id.toLowerCase() === normalizedId ||
      (skill as { numericId?: string }).numericId === id ||
      skill.name.toLowerCase() === normalizedId
  );
};

/**
 * Resolve a skill's display name from the taxonomy or known fallback names.
 * Unknown identifiers are displayed as supplied.
 */
export const skillName = (skills: Skill[] = [], id: string): string => {
  const found = findSkill(skills, id);
  if (found) return found.name;
  if (KNOWN_SKILL_NAMES[id.toLowerCase()]) return KNOWN_SKILL_NAMES[id.toLowerCase()];
  return id || "Unknown skill";
};

/**
 * Resolve a skill's domain, using General for unknown skills.
 */
export const skillDomain = (skills: Skill[] = [], id: string): string => {
  const found = findSkill(skills, id);
  if (found) return found.domain;
  return "General";
};

/**
 * Group skill identifiers by their nonempty domain labels.
 */
export const domainGroups = (skills: Skill[] = []): { label: string; skills: string[] }[] => {
  const domains = [...new Set(skills.map((s) => s.domain).filter(Boolean))];
  return domains.map((label) => ({
    label,
    skills: skills.filter((s) => s.domain === label).map((s) => s.id),
  }));
};

/**
 * Select skills belonging to a domain, ignoring case.
 */
export const domainSkills = (skills: Skill[] = [], domain: string): Skill[] => {
  return skills.filter((s) => s.domain.toLowerCase() === domain.toLowerCase());
};

/**
 * Convert a student's score map into named skill entries.
 * Resolve active taxonomy skills first, preferring the skill id over its numeric
 * alias; then add any unmatched score keys with fallback names and domains.
 */
export const skillEntries = (
  student: Student,
  skills: Skill[] = []
): { id: string; name: string; domain: string; score: number }[] => {
  if (!student || !student.scores) return [];

  // Track both aliases when a taxonomy skill is matched so one skill is not emitted twice.
  const seenSkillCodes = new Set<string>();
  const entries: { id: string; name: string; domain: string; score: number }[] = [];

  // Resolve known skills first so entries use the current taxonomy's names and domains.
  for (const skill of skills) {
    const numericId = (skill as { numericId?: string }).numericId;
    let score: number | undefined;

    if (Object.hasOwn(student.scores, skill.id)) {
      score = student.scores[skill.id];
    } else if (numericId && Object.hasOwn(student.scores, numericId)) {
      score = student.scores[numericId];
    }

    if (score !== undefined) {
      seenSkillCodes.add(skill.id.toLowerCase());
      if (numericId) seenSkillCodes.add(numericId);
      entries.push({
        id: skill.id,
        name: skill.name,
        domain: skill.domain,
        score,
      });
    }
  }

  // Preserve scores absent from the current taxonomy with fallback name/domain labels.
  for (const [rawId, score] of Object.entries(student.scores)) {
    const rawLower = rawId.toLowerCase();
    if (!seenSkillCodes.has(rawLower)) {
      seenSkillCodes.add(rawLower);
      entries.push({
        id: rawId,
        name: skillName(skills, rawId),
        domain: skillDomain(skills, rawId),
        score,
      });
    }
  }

  return entries;
};

/**
 * Return the student's domain averages, preferring values supplied by the backend.
 * Otherwise derive them from skillEntries so taxonomy aliases and fallback skills
 * are handled consistently with the dashboard's per-skill summaries.
 */
export const domainScores = (
  student: Student,
  skills: Skill[] = []
): { domain: string; score: number }[] => {
  if (!student) return [];

  // If backend provided domainAverages, prioritize them
  if (student.domainAverages && Object.keys(student.domainAverages).length > 0) {
    return Object.entries(student.domainAverages).map(([domain, score]) => ({
      domain,
      score: Number(score),
    }));
  }

  const entries = skillEntries(student, skills);
  const domains = [...new Set(skills.map((s) => s.domain).concat(entries.map((e) => e.domain)))].filter(Boolean);

  return domains.map((domain) => {
    const vals = entries.filter((e) => e.domain.toLowerCase() === domain.toLowerCase()).map((e) => e.score);
    return {
      domain,
      score: vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)) : 0,
    };
  });
};

/**
 * Get a student's score for a domain, falling back to a calculated average or zero.
 */
export const studentDomainScore = (student: Student, domain: string, skills: Skill[] = []): number => {
  if (!student) return 0;
  if (student.domainAverages && student.domainAverages[domain] !== undefined) {
    return Number(student.domainAverages[domain]);
  }
  const dMap = domainScores(student, skills);
  const found = dMap.find((d) => d.domain.toLowerCase() === domain.toLowerCase());
  return found ? found.score : 0;
};

/**
 * Average student scores for a domain and round to one decimal place.
 * An empty student list produces zero.
 */
export const domainAverage = (students: Student[] = [], domain: string, skills: Skill[] = []): number => {
  if (!students.length) return 0;
  const scores = students.map((s) => studentDomainScore(s, domain, skills));
  return Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1));
};

/**
 * Find the student's lowest-scoring domain, or null when no scores exist.
 */
export const weakestDomain = (
  student: Student,
  skills: Skill[] = []
): { domain: string; score: number } | null => {
  const dScores = domainScores(student, skills);
  if (!dScores.length) return null;
  return [...dScores].sort((a, b) => a.score - b.score)[0] ?? null;
};
