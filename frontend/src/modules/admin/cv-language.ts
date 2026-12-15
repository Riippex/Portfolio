import type { CvEntry, CvSpokenLanguage, ProficiencyLevel, StudioDraft } from "./draft";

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

const spanishTerms = new Map([
  ["English", "Inglés"], ["Spanish", "Español"], ["Portuguese", "Portugués"], ["French", "Francés"],
  ["Languages", "Lenguajes"], ["Frontend", "Frontend"], ["Backend", "Backend"],
  ["AI and Machine Learning", "IA y aprendizaje automático"], ["Cloud & Data", "Nube y datos"],
  ["Engineering and DevOps", "Ingeniería y DevOps"],
  ["professional working proficiency", "competencia profesional"],
]);

export function proficiencyLabel(level: ProficiencyLevel, language: CvLanguage): string {
  if (level === "native") return language === "es" ? "Nativo" : "Native";
  return level;
}

export function spokenLanguageLine(entry: CvSpokenLanguage, language: CvLanguage): string {
  const detail = [proficiencyLabel(entry.level, language), entry.note].filter(Boolean).join(", ");
  return detail ? `${entry.name}: ${detail}` : entry.name;
}

export function cvProjects(draft: StudioDraft): CvEntry[] {
  const portfolio = draft.cv.includeProjects ? draft.projects.filter(project => project.name.trim() && project.summary.trim()) : [];
  return [...draft.cv.selectedProjects, ...portfolio.map(project => ({
    title: project.name, organization: "", period: "", location: "", bullets: [project.summary], technologies: [],
  }))];
}

export function localizeCv(draft: StudioDraft, translations: ReadonlyMap<string, string>) {
  const pending = new Set<string>();
  const translate = (value: string) => {
    if (!value.trim()) return value;
    const translated = translations.get(value) ?? spanishTerms.get(value);
    if (translated === undefined) pending.add(value);
    return translated ?? value;
  };
  const cv = { ...draft.cv, headline: translate(draft.cv.headline), summary: translate(draft.cv.summary),
    skills: draft.cv.skills.map(group => ({ ...group, category: translate(group.category) })),
    languages: draft.cv.languages.map(entry => ({ ...entry, name: translate(entry.name), note: translate(entry.note) })) };
  for (const key of cvSections) {
    cv[key] = cv[key].map(entry => ({
      ...entry, title: translate(entry.title), location: translate(entry.location),
      period: entry.period.replace(/\bpresent\b/gi, "Actualidad"),
      bullets: entry.bullets.map(translate),
    }));
  }
  const projects = cv.includeProjects ? draft.projects.map(project => ({ ...project, summary: translate(project.summary) })) : draft.projects;
  return { draft: { ...draft, cv, projects }, missing: pending.size, pending };
}

type DeviceTranslator = { translate(text: string): Promise<string>; destroy(): void };
type TranslatorApi = { create(options: { sourceLanguage: string; targetLanguage: string }): Promise<DeviceTranslator> };

export async function translateCvOnDevice(draft: StudioDraft, existing: ReadonlyMap<string, string>) {
  const { pending } = localizeCv(draft, existing);
  if (pending.size === 0) return new Map(existing);
  const api = (globalThis as typeof globalThis & { Translator?: TranslatorApi }).Translator;
  if (!api) throw new Error("This browser cannot translate new CV text. Open the studio in a supported desktop Chrome browser.");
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
