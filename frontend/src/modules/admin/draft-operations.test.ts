import { describe, expect, it } from "vitest";
import type { StudioDraft } from "./draft";
import {
  applyCvFieldsPatch,
  applyUpdateCvLanguages,
  applyUpdateCvSkills,
  applyUpsertCvEntry,
  applyUpsertProject,
  DraftOperationError,
  listProjectSummaries,
  readCvSectionView,
} from "./draft-operations";

const embeddedJpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/";

const syntheticDraft: StudioDraft = {
  version: 3,
  projects: [
    {
      name: "Synthetic Atlas",
      summary: "Internal demo workflow.",
      cover: embeddedJpeg,
      coverAlt: "Atlas screen",
      publishedSlug: "atlas",
    },
    {
      name: "Synthetic Beacon",
      summary: "Bundled asset project.",
      cover: "/projects/beacon.webp",
      coverAlt: "Beacon screen",
      publishedSlug: "beacon",
    },
  ],
  cv: {
    name: "Sofía Muñoz",
    headline: "Software Engineer",
    location: "Bogotá, Colombia",
    email: "private-synthetic@example.invalid",
    phone: "+57 300 000 0000",
    summary: "Builds distributed systems.",
    experience: [
      {
        title: "Backend Engineer",
        organization: "Synthetic Labs",
        period: "2024 - Present",
        location: "Remote",
        bullets: ["Built stateless APIs."],
        technologies: ["TypeScript", "C#"],
      },
    ],
    selectedProjects: [],
    education: [],
    training: [],
    skills: [{ category: "Languages", names: ["TypeScript", "C#"] }],
    languages: [{ name: "Spanish", level: "native", note: "" }],
    includeProjects: true,
  },
  translations: [
    ["Software Engineer", "Ingeniera de software"],
    ["Builds distributed systems.", "Construye sistemas distribuidos."],
  ],
};

describe("shared Studio draft operations", () => {
  it("omits inline base64 cover bytes and private contact values from default read projections", () => {
    const projects = listProjectSummaries(syntheticDraft);
    expect(projects).toEqual([
      {
        index: 0,
        name: "Synthetic Atlas",
        summary: "Internal demo workflow.",
        publishedSlug: "atlas",
        coverKind: "embedded",
        coverPath: null,
        coverAlt: "Atlas screen",
      },
      {
        index: 1,
        name: "Synthetic Beacon",
        summary: "Bundled asset project.",
        publishedSlug: "beacon",
        coverKind: "bundled",
        coverPath: "/projects/beacon.webp",
        coverAlt: "Beacon screen",
      },
    ]);
    expect(JSON.stringify(projects)).not.toContain("data:image/jpeg");

    const profile = readCvSectionView(syntheticDraft, "profile");
    expect(profile).toEqual({
      section: "profile",
      data: {
        name: "Sofía Muñoz",
        headline: "Software Engineer",
        location: "Bogotá, Colombia",
        summary: "Builds distributed systems.",
        includeProjects: true,
        hasEmail: true,
        hasPhone: true,
      },
    });
    expect(JSON.stringify(profile)).not.toContain("private-synthetic@example.invalid");
    expect(JSON.stringify(profile)).not.toContain("+57 300 000 0000");

    const translationsPage = readCvSectionView(syntheticDraft, "translations", { offset: 1, limit: 1 });
    expect(translationsPage).toEqual({
      section: "translations",
      total: 2,
      offset: 1,
      limit: 1,
      pairs: [["Builds distributed systems.", "Construye sistemas distribuidos."]],
    });
  });

  it("updates CV fields and translations while keeping untouched fields, contact info, and covers intact", () => {
    const updated = applyCvFieldsPatch(syntheticDraft, {
      headline: "Staff Software Engineer",
      upsertTranslations: [
        ["Software Engineer", "Ingeniera de software senior"],
        ["Staff Software Engineer", "Ingeniera de software principal"],
      ],
      removeTranslationSources: ["Builds distributed systems."],
    });

    expect(updated.cv.headline).toBe("Staff Software Engineer");
    expect(updated.cv.email).toBe("private-synthetic@example.invalid");
    expect(updated.cv.phone).toBe("+57 300 000 0000");
    expect(updated.projects[0].cover).toBe(embeddedJpeg);
    expect(updated.translations).toEqual([
      ["Software Engineer", "Ingeniera de software senior"],
      ["Staff Software Engineer", "Ingeniera de software principal"],
    ]);
  });

  it("adds and updates CV entries, skills, and languages with strict validation", () => {
    const added = applyUpsertCvEntry(syntheticDraft, {
      section: "education",
      entry: {
        title: "B.S. Software Engineering",
        organization: "Synthetic University",
        period: "In progress",
        location: "Bogotá",
        bullets: [],
        technologies: [],
      },
    });
    expect(added.action).toBe("created");
    expect(added.index).toBe(0);
    expect(added.draft.cv.education).toHaveLength(1);
    expect(added.draft.translations).toEqual(syntheticDraft.translations);

    const updated = applyUpsertCvEntry(added.draft, {
      section: "experience",
      index: 0,
      entry: {
        title: "Senior Backend Engineer",
      },
    });
    expect(updated.action).toBe("updated");
    expect(updated.draft.cv.experience[0]).toEqual({
      title: "Senior Backend Engineer",
      organization: "Synthetic Labs",
      period: "2024 - Present",
      location: "Remote",
      bullets: ["Built stateless APIs."],
      technologies: ["TypeScript", "C#"],
    });

    const createdMinimal = applyUpsertCvEntry(updated.draft, {
      section: "training",
      entry: { title: "Cloud Security" },
    });
    expect(createdMinimal.action).toBe("created");
    expect(createdMinimal.draft.cv.training[0]).toEqual({
      title: "Cloud Security",
      organization: "",
      period: "",
      location: "",
      bullets: [],
      technologies: [],
    });

    const withSkills = applyUpdateCvSkills(createdMinimal.draft, [
      { category: "Cloud", names: ["Cloudflare Workers", "Cloud Run"] },
    ]);
    expect(withSkills.cv.skills).toEqual([{ category: "Cloud", names: ["Cloudflare Workers", "Cloud Run"] }]);

    const withLanguages = applyUpdateCvLanguages(withSkills, [
      { name: "Spanish", level: "native", note: "" },
      { name: "English", level: "C1", note: "" },
    ]);
    expect(withLanguages.cv.languages).toHaveLength(2);

    expect(() => applyUpsertCvEntry(syntheticDraft, {
      section: "experience",
      index: 5,
      entry: syntheticDraft.cv.experience[0],
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertCvEntry(syntheticDraft, {
      section: "experience",
      index: 0,
      entry: {},
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertCvEntry(syntheticDraft, {
      section: "training",
      entry: { title: "   " },
    })).toThrow(DraftOperationError);

    expect(() => applyCvFieldsPatch(syntheticDraft, {})).toThrow(DraftOperationError);
  });

  it("enforces Studio project validation rules and preserves embedded covers on update", () => {
    const edited = applyUpsertProject(syntheticDraft, {
      index: 0,
      summary: "  Refined summary without touching cover bytes.  ",
    });
    expect(edited.action).toBe("updated");
    expect(edited.draft.projects[0].cover).toBe(embeddedJpeg);
    expect(edited.draft.projects[0].summary).toBe("Refined summary without touching cover bytes.");

    const added = applyUpsertProject(edited.draft, {
      name: "  Synthetic Compass  ",
      summary: "  New draft project.  ",
      publishedSlug: "compass",
      coverPath: "/projects/compass.webp",
      coverAlt: "  Compass preview  ",
    });
    expect(added.action).toBe("created");
    expect(added.index).toBe(2);
    expect(added.draft.projects[2]).toEqual({
      name: "Synthetic Compass",
      summary: "New draft project.",
      publishedSlug: "compass",
      cover: "/projects/compass.webp",
      coverAlt: "Compass preview",
    });

    // Clearing a cover also clears coverAlt when coverAlt is omitted.
    const clearedCover = applyUpsertProject(added.draft, {
      index: 2,
      coverPath: "",
    });
    expect(clearedCover.draft.projects[2].cover).toBe("");
    expect(clearedCover.draft.projects[2].coverAlt).toBe("");

    // Creating or updating with blank trimmed name, blank trimmed summary, or cover without coverAlt fails.
    expect(() => applyUpsertProject(syntheticDraft, {
      name: "   ",
      summary: "Valid summary.",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      name: "Valid name",
      summary: "   ",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      name: "Valid name",
      summary: "Valid summary.",
      coverPath: "/projects/missing-alt.webp",
      coverAlt: "   ",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      index: 0,
      name: "   ",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      index: 0,
      summary: "   ",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      index: 0,
      coverAlt: "   ",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      index: 0,
      coverPath: "data:image/jpeg;base64,/9j/4AAQ",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      index: 0,
      coverPath: "https://evil.example/cover.webp",
    })).toThrow(DraftOperationError);

    expect(() => applyUpsertProject(syntheticDraft, {
      name: "Duplicate",
      summary: "Collides with existing slug.",
      publishedSlug: "atlas",
    })).toThrow(DraftOperationError);
  });
});
