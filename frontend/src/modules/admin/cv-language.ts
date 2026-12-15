import type { CvEntry, StudioDraft } from "./draft";

export type CvLanguage = "en" | "es";
export const cvLabels = {
  en: { summary: "Professional Summary", experience: "Professional Experience", selectedProjects: "Selected Projects",
    education: "Education", training: "Certifications and Additional Training", skills: "Technical Skills",
    languages: "Languages", technologies: "Technologies" },
  es: { summary: "Resumen profesional", experience: "Experiencia profesional", selectedProjects: "Proyectos destacados",
    education: "Educación", training: "Certificaciones y formación adicional", skills: "Habilidades técnicas",
    languages: "Idiomas", technologies: "Tecnologías" },
};

export const cvSections = ["experience", "selectedProjects", "education", "training"] as const;
export type CvSection = typeof cvSections[number];

export function cvProjects(draft: StudioDraft): CvEntry[] {
  const portfolio = draft.cv.includeProjects ? draft.projects.filter(project => project.name.trim() && project.summary.trim()) : [];
  return [...draft.cv.selectedProjects, ...portfolio.map(project => ({
    title: project.name, organization: "", period: "", location: "", bullets: [project.summary], technologies: [],
  }))];
}

export function localizeCv(draft: StudioDraft, translations: ReadonlyMap<string, string>) {
  let missing = 0;
  const translate = (value: string) => {
    if (!value.trim()) return value;
    const translated = translations.get(value);
    if (translated === undefined) missing++;
    return translated ?? value;
  };
  const cv = { ...draft.cv, headline: translate(draft.cv.headline), summary: translate(draft.cv.summary),
    skills: translate(draft.cv.skills), languages: translate(draft.cv.languages) };
  for (const key of cvSections) {
    cv[key] = cv[key].map(entry => ({
      ...entry, title: translate(entry.title), location: translate(entry.location),
      period: entry.period.replace(/\bpresent\b/gi, "Actualidad"),
      bullets: entry.bullets.map(translate),
    }));
  }
  const projects = cv.includeProjects ? draft.projects.map(project => ({ ...project, summary: translate(project.summary) })) : draft.projects;
  return { draft: { ...draft, cv, projects }, missing };
}

type DeviceTranslator = { translate(text: string): Promise<string>; destroy(): void };
type TranslatorApi = { create(options: { sourceLanguage: string; targetLanguage: string }): Promise<DeviceTranslator> };

export async function translateCvOnDevice(draft: StudioDraft, existing: ReadonlyMap<string, string>) {
  const api = (globalThis as typeof globalThis & { Translator?: TranslatorApi }).Translator;
  if (!api) throw new Error("This browser cannot translate new CV text. Open the studio in a supported desktop Chrome browser.");
  const { cv } = draft;
  const values = new Set([cv.headline, cv.summary, cv.skills, cv.languages,
    ...cvSections.flatMap(key => cv[key].flatMap(entry => [entry.title, entry.location, ...entry.bullets])),
    ...(cv.includeProjects ? draft.projects.map(project => project.summary) : []),
  ]);
  const pending = [...values].filter(value => value.trim() && !existing.has(value));
  if (pending.length === 0) return new Map(existing);
  const translator = await api.create({ sourceLanguage: "en", targetLanguage: "es" });
  const result = new Map(existing);
  try {
    for (const value of pending) {
      const translated = (await translator.translate(value)).trim();
      if (!translated) throw new Error("The translator returned an empty field. Try again.");
      result.set(value, translated);
    }
    return result;
  } finally {
    translator.destroy();
  }
}
