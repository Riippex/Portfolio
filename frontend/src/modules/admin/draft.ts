export const MAX_PROJECTS = 12;
export const MAX_TITLE = 100;
export const MAX_DESCRIPTION = 1000;
const MAX_CV_SECTION = 1800;
export const MAX_CV_LIST_ITEMS = 900;
export const MAX_CV_ENTRIES = 16;
export const MAX_CV_BULLETS = 12;
export const MAX_CV_TECHNOLOGIES = 24;
export const MAX_CV_BULLET = 450;
export const MAX_CV_TECHNOLOGY = 60;
export const MAX_IMAGE_BYTES = 600_000;
export const MAX_DRAFT_BYTES = 11_000_000;
export const MAX_CV_TRANSLATIONS = 900;
export const MAX_CV_TRANSLATION_TEXT = 3000;

export interface ProjectDraft {
  name: string;
  summary: string;
  cover: string;
  coverAlt: string;
  publishedSlug: string | null;
}

export interface CvEntry {
  title: string;
  organization: string;
  period: string;
  location: string;
  bullets: string[];
  technologies: string[];
}

export interface CvSkillGroup {
  category: string;
  names: string[];
}

export const proficiencyLevels = ["A1", "A2", "B1", "B2", "C1", "C2", "native"] as const;
export type ProficiencyLevel = typeof proficiencyLevels[number] | "";

export interface CvSpokenLanguage {
  name: string;
  level: ProficiencyLevel;
  note: string;
}

export interface CvDraft {
  name: string;
  headline: string;
  location: string;
  email: string;
  phone: string;
  summary: string;
  experience: CvEntry[];
  selectedProjects: CvEntry[];
  education: CvEntry[];
  training: CvEntry[];
  skills: CvSkillGroup[];
  languages: CvSpokenLanguage[];
  includeProjects: boolean;
}

export interface StudioDraft {
  version: 3;
  projects: ProjectDraft[];
  cv: CvDraft;
  translations?: [string, string][];
}

const bundledCover = /^\/projects\/[a-z0-9-]+\.(?:svg|webp|png|jpe?g)$/;
const imageData = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

function readText(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    throw new Error("The draft contains an invalid text field.");
  }
  return value;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("The draft format is invalid.");
  }
  return value as Record<string, unknown>;
}

function readProject(value: unknown): ProjectDraft {
  const project = record(value);
  const name = readText(project.name, MAX_TITLE);
  const summary = readText(project.summary, MAX_DESCRIPTION);
  const cover = readText(project.cover, Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 23);
  const coverAlt = readText(project.coverAlt, 240);
  const publishedSlug = project.publishedSlug;
  if (publishedSlug !== null && (typeof publishedSlug !== "string" || !/^[a-z0-9-]{1,100}$/.test(publishedSlug))) {
    throw new Error("The case study slug is invalid.");
  }
  if (cover && !bundledCover.test(cover) && !imageData.test(cover)) {
    throw new Error("A cover must be a portfolio image or an imported JPEG.");
  }
  return { name, summary, cover, coverAlt, publishedSlug };
}

export function parseDraft(text: string): StudioDraft {
  if (text.length > MAX_DRAFT_BYTES) throw new Error("The draft file is too large.");
  const draft = record(JSON.parse(text));
  if ((draft.version !== 1 && draft.version !== 2 && draft.version !== 3)
    || !Array.isArray(draft.projects) || draft.projects.length > MAX_PROJECTS) {
    throw new Error("This draft version or project count is unsupported.");
  }
  const projects = draft.projects.map(readProject);
  const slugs = projects.flatMap(project => project.publishedSlug ? [project.publishedSlug] : []);
  if (new Set(slugs).size !== slugs.length) throw new Error("The draft repeats a published project.");
  return {
    version: 3,
    projects,
    cv: readCv(draft.cv, draft.version === 1),
    ...(draft.translations === undefined ? {} : { translations: readCvTranslations(draft.translations) }),
  };
}

export function emptyCvEntry(): CvEntry {
  return { title: "", organization: "", period: "", location: "", bullets: [], technologies: [] };
}

function readList<T>(value: unknown, max: number, read: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max) throw new Error("A CV list exceeds its limit.");
  return value.map(read);
}

export function readCvTranslations(value: unknown): [string, string][] {
  return readList(value, MAX_CV_TRANSLATIONS, pair => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error("The CV translation format is invalid.");
    return [readText(pair[0], MAX_CV_TRANSLATION_TEXT), readText(pair[1], MAX_CV_TRANSLATION_TEXT)];
  });
}

function readCvEntry(value: unknown): CvEntry {
  const entry = record(value);
  const title = readText(entry.title, MAX_TITLE).trim();
  if (!title) throw new Error("Every CV entry must have a title.");
  return {
    title,
    organization: readText(entry.organization, MAX_TITLE),
    period: readText(entry.period, 40),
    location: readText(entry.location, MAX_TITLE),
    bullets: readList(entry.bullets, MAX_CV_BULLETS, line => readText(line, MAX_CV_BULLET)),
    technologies: readList(entry.technologies, MAX_CV_TECHNOLOGIES, item => readText(item, MAX_CV_TECHNOLOGY)),
  };
}

function nonEmptyLabel(value: unknown): string {
  const label = readText(value, MAX_CV_SECTION).trim();
  if (!label) throw new Error("Every skill and language must have a name.");
  return label;
}

function readSkills(value: unknown): CvSkillGroup[] {
  if (typeof value === "string") {
    const groups = new Map<string, string[]>();
    for (const line of readText(value, MAX_CV_SECTION).split(/\r\n?|\n/)) {
      const separator = line.indexOf(":");
      const category = separator > 0 ? line.slice(0, separator).trim() : "";
      const names = line.slice(separator > 0 ? separator + 1 : 0).split(",").map(name => name.trim()).filter(Boolean);
      if (names.length) groups.set(category, [...(groups.get(category) ?? []), ...names]);
    }
    return [...groups].map(([category, names]) => ({ category, names }));
  }
  const groups = readList(value, MAX_CV_LIST_ITEMS, item => {
    const group = record(item);
    return { category: readText(group.category, MAX_CV_SECTION).trim(), names: readList(group.names, MAX_CV_LIST_ITEMS, nonEmptyLabel) };
  });
  if (groups.reduce((count, group) => count + group.names.length, 0) > MAX_CV_LIST_ITEMS) {
    throw new Error("A CV list exceeds its limit.");
  }
  return groups.filter(group => group.names.length > 0);
}

function readLanguages(value: unknown): CvSpokenLanguage[] {
  if (typeof value === "string") {
    return readText(value, MAX_CV_SECTION).split(/\r\n?|\n/).flatMap(line => {
      if (!line.trim()) return [];
      const separator = line.indexOf(":");
      if (separator < 1) return [{ name: line.trim(), level: "", note: "" }];
      const name = line.slice(0, separator).trim();
      const proficiency = line.slice(separator + 1).trim();
      const match = /^(Native|(?:(?:Basic|Elementary|Intermediate|Upper Intermediate|Advanced|Proficient)\s+)?\(?([ABC][12])\)?)(?:\s*[,;–-]\s*|$)/i.exec(proficiency);
      const level = match ? (match[2]?.toUpperCase() ?? "native") as ProficiencyLevel : "";
      return [{ name, level, note: proficiency.slice(match?.[0].length ?? 0).trim() }];
    });
  }
  return readList(value, MAX_CV_LIST_ITEMS, item => {
    const entry = record(item);
    const level = proficiencyLevels.find(option => option === entry.level) ?? "";
    if (!level && entry.level !== "") throw new Error("The CV language level is invalid.");
    return { name: nonEmptyLabel(entry.name), level, note: readText(entry.note, MAX_CV_SECTION).trim() };
  });
}

export function readCv(value: unknown, legacy = false): CvDraft {
  const cv = record(value);
  if (typeof cv.includeProjects !== "boolean") throw new Error("The CV project preference is invalid.");
  function migrate(value: unknown, title: string): CvEntry[] {
    const text = readText(value, MAX_CV_SECTION);
    const lines = text.split(/\r\n?|\n/).flatMap(line => line.match(/.{1,450}/gu) ?? [])
      .map(line => line.trim()).filter(Boolean);
    // Keep legacy text available even when it contains many short lines.
    const pieces: string[] = [];
    for (const line of lines) {
      const last = pieces.at(-1);
      if (last && last.length + line.length + 1 <= MAX_CV_BULLET) pieces[pieces.length - 1] = `${last}\n${line}`;
      else pieces.push(line);
    }
    return pieces.length > 0 ? [{ ...emptyCvEntry(), title, bullets: pieces }] : [];
  }
  return {
    name: readText(cv.name, MAX_TITLE),
    headline: readText(cv.headline, MAX_TITLE),
    location: legacy ? "" : readText(cv.location, MAX_TITLE),
    email: legacy ? "" : readText(cv.email, 254),
    phone: legacy ? "" : readText(cv.phone, 40),
    summary: readText(cv.summary, MAX_DESCRIPTION),
    experience: legacy ? migrate(cv.experience, "Imported experience") : readList(cv.experience, MAX_CV_ENTRIES, readCvEntry),
    selectedProjects: legacy ? [] : readList(cv.selectedProjects, MAX_CV_ENTRIES, readCvEntry),
    education: legacy ? migrate(cv.education, "Imported education") : readList(cv.education, MAX_CV_ENTRIES, readCvEntry),
    training: legacy ? [] : readList(cv.training, MAX_CV_ENTRIES, readCvEntry),
    skills: readSkills(cv.skills),
    languages: legacy ? [] : readLanguages(cv.languages),
    includeProjects: cv.includeProjects,
  };
}

export async function prepareCover(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5_000_000) {
    throw new Error("Choose a JPEG, PNG or WebP file up to 5 MB.");
  }
  const decoded = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1280 / Math.max(decoded.width, decoded.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(decoded.width * scale));
    canvas.height = Math.max(1, Math.round(decoded.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("The browser could not prepare the cover.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(decoded, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL("image/jpeg", 0.8);
    if (!imageData.test(jpeg) || jpeg.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 23) {
      throw new Error("Choose a simpler or smaller cover image.");
    }
    return jpeg;
  } finally {
    decoded.close();
  }
}

export function downloadFile(body: Blob, filename: string) {
  const url = URL.createObjectURL(body);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
