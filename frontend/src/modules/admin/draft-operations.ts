import {
  MAX_CV_BULLET,
  MAX_CV_BULLETS,
  MAX_CV_ENTRIES,
  MAX_CV_LIST_ITEMS,
  MAX_CV_TECHNOLOGIES,
  MAX_CV_TECHNOLOGY,
  MAX_CV_TRANSLATIONS,
  MAX_CV_TRANSLATION_TEXT,
  MAX_DESCRIPTION,
  MAX_PROJECTS,
  MAX_TITLE,
  parseDraft,
  proficiencyLevels,
  type CvEntry,
  type CvSkillGroup,
  type CvSpokenLanguage,
  type ProjectDraft,
  type StudioDraft,
} from "./draft";

export const CV_SECTIONS = [
  "profile",
  "summary",
  "experience",
  "selectedProjects",
  "education",
  "training",
  "skills",
  "languages",
  "translations",
] as const;

export type CvSectionName = typeof CV_SECTIONS[number];

export const CV_ENTRY_SECTIONS = [
  "experience",
  "selectedProjects",
  "education",
  "training",
] as const;

export type CvEntrySectionName = typeof CV_ENTRY_SECTIONS[number];

export const DEFAULT_READ_LIMIT = 50;
export const MAX_READ_LIMIT = 200;

const BUNDLED_COVER_PATTERN = /^\/projects\/[a-z0-9-]+\.(?:svg|webp|png|jpe?g)$/;
const EMBEDDED_COVER_PREFIX = "data:image/jpeg;base64,";

export interface ProjectSummaryView {
  readonly index: number;
  readonly name: string;
  readonly summary: string;
  readonly publishedSlug: string | null;
  readonly coverKind: "none" | "bundled" | "embedded";
  readonly coverPath: string | null;
  readonly coverAlt: string;
}

export interface CvProfileView {
  readonly name: string;
  readonly headline: string;
  readonly location: string;
  readonly summary: string;
  readonly includeProjects: boolean;
  readonly hasEmail: boolean;
  readonly hasPhone: boolean;
}

export interface CvFieldsPatch {
  readonly name?: string;
  readonly headline?: string;
  readonly location?: string;
  readonly summary?: string;
  readonly includeProjects?: boolean;
  readonly upsertTranslations?: ReadonlyArray<readonly [string, string]>;
  readonly removeTranslationSources?: ReadonlyArray<string>;
}

export interface CvEntryPatch {
  readonly title?: string;
  readonly organization?: string;
  readonly period?: string;
  readonly location?: string;
  readonly bullets?: string[];
  readonly technologies?: string[];
}

export interface UpsertCvEntryInput {
  readonly section: CvEntrySectionName;
  readonly index?: number;
  readonly entry: CvEntryPatch;
}

export interface UpsertProjectInput {
  readonly index?: number;
  readonly name?: string;
  readonly summary?: string;
  readonly coverAlt?: string;
  readonly publishedSlug?: string | null;
  readonly coverPath?: string | null;
}

export class DraftOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftOperationError";
  }
}

export function createEmptyStudioDraft(): StudioDraft {
  return {
    version: 3,
    projects: [],
    cv: {
      name: "",
      headline: "",
      location: "",
      email: "",
      phone: "",
      summary: "",
      experience: [],
      selectedProjects: [],
      education: [],
      training: [],
      skills: [],
      languages: [],
      includeProjects: true,
    },
  };
}

export function projectToSummary(project: ProjectDraft, index: number): ProjectSummaryView {
  const coverKind = project.cover.length === 0
    ? "none"
    : project.cover.startsWith(EMBEDDED_COVER_PREFIX)
      ? "embedded"
      : "bundled";

  return {
    index,
    name: project.name,
    summary: project.summary,
    publishedSlug: project.publishedSlug,
    coverKind,
    // Never emit inline base64 cover bytes in default tool results.
    coverPath: coverKind === "bundled" ? project.cover : null,
    coverAlt: project.coverAlt,
  };
}

export function listProjectSummaries(draft: StudioDraft): ProjectSummaryView[] {
  return draft.projects.map(projectToSummary);
}

export function readCvSectionView(
  draft: StudioDraft,
  section: CvSectionName,
  options: { offset?: number; limit?: number } = {},
) {
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  const limit = Math.min(MAX_READ_LIMIT, Math.max(1, Math.trunc(options.limit ?? DEFAULT_READ_LIMIT)));

  switch (section) {
    case "profile": {
      const profile: CvProfileView = {
        name: draft.cv.name,
        headline: draft.cv.headline,
        location: draft.cv.location,
        summary: draft.cv.summary,
        includeProjects: draft.cv.includeProjects,
        // Private contact values (email, phone) stay out of default MCP tool results.
        hasEmail: draft.cv.email.length > 0,
        hasPhone: draft.cv.phone.length > 0,
      };
      return { section, data: profile };
    }
    case "summary":
      return {
        section,
        data: {
          summary: draft.cv.summary,
          includeProjects: draft.cv.includeProjects,
        },
      };
    case "experience":
    case "selectedProjects":
    case "education":
    case "training": {
      const all = draft.cv[section];
      const slice = all.slice(offset, offset + limit).map((entry, i) => ({ index: offset + i, ...entry }));
      return { section, total: all.length, offset, limit, entries: slice };
    }
    case "skills": {
      const all = draft.cv.skills;
      const slice = all.slice(offset, offset + limit).map((group, i) => ({ index: offset + i, ...group }));
      return { section, total: all.length, offset, limit, groups: slice };
    }
    case "languages": {
      const all = draft.cv.languages;
      const slice = all.slice(offset, offset + limit).map((lang, i) => ({ index: offset + i, ...lang }));
      return { section, total: all.length, offset, limit, languages: slice };
    }
    case "translations": {
      const all = draft.translations ?? [];
      const slice = all.slice(offset, offset + limit);
      return { section, total: all.length, offset, limit, pairs: slice };
    }
  }
}

function validateNextDraft(candidate: StudioDraft): StudioDraft {
  try {
    return parseDraft(JSON.stringify(candidate));
  } catch (error) {
    throw new DraftOperationError(error instanceof Error ? error.message : "The updated draft is invalid.");
  }
}

function mergeTranslations(
  existing: ReadonlyArray<readonly [string, string]> | undefined,
  upserts: ReadonlyArray<readonly [string, string]> | undefined,
  removals: ReadonlyArray<string> | undefined,
): [string, string][] | undefined {
  if (upserts === undefined && removals === undefined) {
    return existing ? existing.map(([en, es]) => [en, es]) : undefined;
  }

  const removeSet = new Set(removals ?? []);
  const ordered: [string, string][] = [];
  const indexBySource = new Map<string, number>();

  for (const [source, target] of existing ?? []) {
    if (removeSet.has(source)) continue;
    indexBySource.set(source, ordered.length);
    ordered.push([source, target]);
  }

  for (const [source, target] of upserts ?? []) {
    if (source.length === 0 || target.length === 0) {
      throw new DraftOperationError("Every translation pair must have non-empty English and Spanish text.");
    }
    if (source.length > MAX_CV_TRANSLATION_TEXT || target.length > MAX_CV_TRANSLATION_TEXT) {
      throw new DraftOperationError("A CV translation exceeds its maximum length.");
    }
    const existingIndex = indexBySource.get(source);
    if (existingIndex !== undefined) {
      ordered[existingIndex] = [source, target];
    } else {
      indexBySource.set(source, ordered.length);
      ordered.push([source, target]);
    }
  }

  if (ordered.length > MAX_CV_TRANSLATIONS) {
    throw new DraftOperationError("The CV translation map exceeds its limit.");
  }

  return ordered;
}

export function applyCvFieldsPatch(draft: StudioDraft, patch: CvFieldsPatch): StudioDraft {
  const hasChange = patch.name !== undefined
    || patch.headline !== undefined
    || patch.location !== undefined
    || patch.summary !== undefined
    || patch.includeProjects !== undefined
    || patch.upsertTranslations !== undefined
    || patch.removeTranslationSources !== undefined;

  if (!hasChange) {
    throw new DraftOperationError("Provide at least one CV field or translation update.");
  }

  const nextTranslations = mergeTranslations(
    draft.translations,
    patch.upsertTranslations,
    patch.removeTranslationSources,
  );

  const next: StudioDraft = {
    ...draft,
    cv: {
      ...draft.cv,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.headline !== undefined ? { headline: patch.headline } : {}),
      ...(patch.location !== undefined ? { location: patch.location } : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
      ...(patch.includeProjects !== undefined ? { includeProjects: patch.includeProjects } : {}),
    },
    ...(nextTranslations === undefined ? {} : { translations: nextTranslations }),
  };

  return validateNextDraft(next);
}

export function applyUpsertCvEntry(
  draft: StudioDraft,
  input: UpsertCvEntryInput,
): { draft: StudioDraft; index: number; action: "created" | "updated" } {
  const current = draft.cv[input.section];
  let index: number;
  let action: "created" | "updated";
  let nextEntries: CvEntry[];

  if (input.index === undefined) {
    if (current.length >= MAX_CV_ENTRIES) {
      throw new DraftOperationError(`Cannot add more than ${MAX_CV_ENTRIES} entries to ${input.section}.`);
    }
    if (input.entry.title === undefined || input.entry.title.trim().length === 0) {
      throw new DraftOperationError("Every CV entry must have a non-empty title.");
    }
    const created: CvEntry = {
      title: input.entry.title,
      organization: input.entry.organization ?? "",
      period: input.entry.period ?? "",
      location: input.entry.location ?? "",
      bullets: input.entry.bullets ?? [],
      technologies: input.entry.technologies ?? [],
    };
    index = current.length;
    action = "created";
    nextEntries = [...current, created];
  } else {
    if (!Number.isInteger(input.index) || input.index < 0 || input.index >= current.length) {
      throw new DraftOperationError(`CV entry index ${input.index} is out of range for ${input.section}.`);
    }
    const hasField = input.entry.title !== undefined
      || input.entry.organization !== undefined
      || input.entry.period !== undefined
      || input.entry.location !== undefined
      || input.entry.bullets !== undefined
      || input.entry.technologies !== undefined;
    if (!hasField) {
      throw new DraftOperationError("Provide at least one CV entry field to update.");
    }
    index = input.index;
    action = "updated";
    nextEntries = current.map((existing, i) => {
      if (i !== index) return existing;
      return {
        title: input.entry.title ?? existing.title,
        organization: input.entry.organization ?? existing.organization,
        period: input.entry.period ?? existing.period,
        location: input.entry.location ?? existing.location,
        bullets: input.entry.bullets ?? existing.bullets,
        technologies: input.entry.technologies ?? existing.technologies,
      };
    });
  }

  const next: StudioDraft = {
    ...draft,
    cv: {
      ...draft.cv,
      [input.section]: nextEntries,
    },
  };

  return { draft: validateNextDraft(next), index, action };
}

export function applyUpdateCvSkills(draft: StudioDraft, skills: CvSkillGroup[]): StudioDraft {
  const next: StudioDraft = {
    ...draft,
    cv: {
      ...draft.cv,
      skills,
    },
  };
  return validateNextDraft(next);
}

export function applyUpdateCvLanguages(draft: StudioDraft, languages: CvSpokenLanguage[]): StudioDraft {
  const next: StudioDraft = {
    ...draft,
    cv: {
      ...draft.cv,
      languages,
    },
  };
  return validateNextDraft(next);
}

export function applyUpsertProject(
  draft: StudioDraft,
  input: UpsertProjectInput,
): { draft: StudioDraft; index: number; action: "created" | "updated" } {
  if (input.coverPath !== undefined && input.coverPath !== null && input.coverPath !== ""
    && !BUNDLED_COVER_PATTERN.test(input.coverPath)) {
    throw new DraftOperationError("coverPath must be empty or a bundled /projects/<slug>.<ext> asset path.");
  }

  let index: number;
  let action: "created" | "updated";
  let nextProjects: ProjectDraft[];

  if (input.index === undefined) {
    if (draft.projects.length >= MAX_PROJECTS) {
      throw new DraftOperationError(`Cannot add more than ${MAX_PROJECTS} projects.`);
    }
    const name = (input.name ?? "").trim();
    const summary = (input.summary ?? "").trim();
    const cover = input.coverPath ?? "";
    const coverAlt = (input.coverAlt ?? "").trim();
    if (!name) {
      throw new DraftOperationError("Creating a project requires a non-empty name.");
    }
    if (!summary) {
      throw new DraftOperationError("Creating a project requires a non-empty description.");
    }
    if (cover && !coverAlt) {
      throw new DraftOperationError("Alternative text (coverAlt) is required whenever a project has a cover.");
    }
    const created: ProjectDraft = {
      name,
      summary,
      cover,
      coverAlt,
      publishedSlug: input.publishedSlug ?? null,
    };
    index = draft.projects.length;
    action = "created";
    nextProjects = [...draft.projects, created];
  } else {
    if (!Number.isInteger(input.index) || input.index < 0 || input.index >= draft.projects.length) {
      throw new DraftOperationError(`Project index ${input.index} is out of range.`);
    }
    const hasField = input.name !== undefined
      || input.summary !== undefined
      || input.coverAlt !== undefined
      || input.publishedSlug !== undefined
      || input.coverPath !== undefined;
    if (!hasField) {
      throw new DraftOperationError("Provide at least one project field to update.");
    }
    index = input.index;
    action = "updated";
    nextProjects = draft.projects.map((existing, i) => {
      if (i !== index) return existing;
      const name = (input.name ?? existing.name).trim();
      const summary = (input.summary ?? existing.summary).trim();
      // Preserve existing embedded JPEG bytes or bundled path when coverPath is omitted.
      const cover = input.coverPath === undefined ? existing.cover : (input.coverPath ?? "");
      const coverAlt = cover === "" && input.coverAlt === undefined && input.coverPath !== undefined
        ? ""
        : (input.coverAlt ?? existing.coverAlt).trim();
      if (!name) {
        throw new DraftOperationError("Project name must be non-empty.");
      }
      if (!summary) {
        throw new DraftOperationError("Project description must be non-empty.");
      }
      if (cover && !coverAlt) {
        throw new DraftOperationError("Alternative text (coverAlt) is required whenever a project has a cover.");
      }
      return {
        name,
        summary,
        cover,
        coverAlt,
        publishedSlug: input.publishedSlug === undefined ? existing.publishedSlug : input.publishedSlug,
      };
    });
  }

  const next: StudioDraft = {
    ...draft,
    projects: nextProjects,
  };

  return { draft: validateNextDraft(next), index, action };
}

export const DRAFT_LIMITS = {
  MAX_PROJECTS,
  MAX_TITLE,
  MAX_DESCRIPTION,
  MAX_CV_ENTRIES,
  MAX_CV_BULLETS,
  MAX_CV_BULLET,
  MAX_CV_TECHNOLOGIES,
  MAX_CV_TECHNOLOGY,
  MAX_CV_LIST_ITEMS,
  MAX_CV_TRANSLATIONS,
  MAX_CV_TRANSLATION_TEXT,
  proficiencyLevels,
} as const;
