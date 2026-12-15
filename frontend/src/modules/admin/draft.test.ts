import { describe, expect, it } from "vitest";
import { parseDraft, readCv, type StudioDraft } from "./draft";
import { buildCvPdf, cvFilename } from "./cv-pdf";

const sample: StudioDraft = {
  version: 3,
  projects: [{
    name: "Example project",
    summary: "A private draft description.",
    cover: "/projects/example.webp",
    coverAlt: "Preview of the example interface.",
    publishedSlug: "example",
  }],
  cv: {
    name: "Sofía Muñoz",
    headline: "Software Engineer",
    location: "",
    email: "",
    phone: "",
    summary: "Builds software for distributed teams.",
    experience: [],
    selectedProjects: [],
    education: [],
    training: [],
    skills: [{ category: "", names: ["TypeScript"] }],
    languages: [{ name: "English", level: "C1", note: "" }],
    includeProjects: true,
  },
};

describe("private studio draft", () => {
  it("reopens a draft with the applied project and CV edits", () => {
    const edited = {
      ...sample,
      projects: [{ ...sample.projects[0], summary: "Updated summary." }],
      cv: { ...sample.cv, education: [{
        title: "Software engineering studies", organization: "", period: "", location: "", bullets: [], technologies: [],
      }] },
    };
    expect(parseDraft(JSON.stringify(edited))).toEqual(edited);
  });

  it("carries reviewed translations with a portable CV draft", () => {
    const translated = { ...sample, translations: [["Software Engineer", "Ingeniera de software"]] };
    expect(parseDraft(JSON.stringify(translated)).translations).toEqual(translated.translations);
    expect(() => parseDraft(JSON.stringify({ ...sample, translations: [["Incomplete pair"]] })))
      .toThrow("The CV translation format is invalid.");
  });

  it("keeps experience and education from earlier draft files", () => {
    const restored = parseDraft(JSON.stringify({
      ...sample, version: 1,
      cv: { ...sample.cv, experience: "First role\nSecond role", education: "Degree details" },
    }));
    expect(restored.cv.experience[0].bullets.join("\n")).toBe("First role\nSecond role");
    expect(restored.cv.education[0].bullets).toEqual(["Degree details"]);
  });

  it("migrates individual skills and language levels without dropping legacy notes", () => {
    const old = { ...sample.cv, skills: "Languages: Python, C#\nCloud: GCP\nDevOps",
      languages: "Spanish: Native\nEnglish: Advanced (C1), professional working proficiency\nItalian: Conversational" };
    const cv = readCv(old);
    expect(cv.skills).toEqual([
      { category: "Languages", names: ["Python", "C#"] }, { category: "Cloud", names: ["GCP"] },
      { category: "", names: ["DevOps"] },
    ]);
    expect(cv.languages).toEqual([
      { name: "Spanish", level: "native", note: "" },
      { name: "English", level: "C1", note: "professional working proficiency" },
      { name: "Italian", level: "", note: "Conversational" },
    ]);
    expect(parseDraft(JSON.stringify({ ...sample, version: 2, cv: old })).cv).toEqual(cv);
    expect(readCv(JSON.parse(JSON.stringify(cv)))).toEqual(cv);
  });

  it.each(["https://example.test/image.jpg", "data:image/svg+xml;base64,AAAA", "/api/contact"])(
    "rejects imported covers outside the local image formats (%s)",
    (cover) => {
      expect(() => parseDraft(JSON.stringify({
        ...sample,
        projects: [{ ...sample.projects[0], cover }],
      }))).toThrow("A cover must be a portfolio image or an imported JPEG.");
    },
  );
});

describe("studio CV", () => {
  it("exports a named text PDF and paginates long project content", () => {
    const longDraft: StudioDraft = {
      ...sample,
      projects: Array.from({ length: 12 }, (_, i) => ({
        ...sample.projects[0],
        name: `Project ${i + 1}`,
        summary: "The project includes a software prototype and a tested workflow. ".repeat(14),
      })),
    };
    const withProjects = buildCvPdf(longDraft, []);
    const withoutProjects = buildCvPdf({ ...longDraft, cv: { ...longDraft.cv, includeProjects: false } }, []);
    expect(withProjects.getNumberOfPages()).toBeGreaterThan(1);
    expect(withoutProjects.getNumberOfPages()).toBe(1);
    expect(withProjects.output().startsWith("%PDF-")).toBe(true);
    expect(cvFilename(longDraft.cv.name)).toBe("sofia-munoz-cv.pdf");
  });
});
