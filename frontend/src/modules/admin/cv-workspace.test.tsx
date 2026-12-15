// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { CvWorkspace } from "./cv-workspace";
import { emptyCvEntry, type StudioDraft } from "./draft";

const starter: StudioDraft = {
  version: 3, projects: [],
  cv: {
    name: "Example Owner", headline: "", location: "", email: "", phone: "", summary: "",
    experience: [{ ...emptyCvEntry(), title: "First role" }, { ...emptyCvEntry(), title: "Second role" }],
    selectedProjects: [], education: [], training: [], skills: [], languages: [], includeProjects: false,
  },
};

function Workspace() {
  const [draft, setDraft] = useState(starter);
  return <CvWorkspace draft={draft} canSave={false} links={[]}
    translations={[["First role", "Primer cargo"], ["Second role", "Segundo cargo"]]}
    onChange={cv => setDraft({ ...draft, cv })} />;
}

afterEach(cleanup);

it("reorders the draft when an editor card is dropped onto the live document", () => {
  render(<Workspace />);
  const preview = within(screen.getByRole("region", { name: "Live preview" }));
  const editor = within(screen.getByRole("region", { name: "CV content" }));
  const handle = editor.getAllByTitle("Drag to reorder")[1];
  const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  fireEvent.dragStart(handle, { dataTransfer });
  fireEvent.drop(preview.getAllByText("Drop here")[0], { dataTransfer });
  expect(editor.getAllByRole("listitem")[0].textContent).toContain("Second role");
  expect(preview.getByText("Second role").compareDocumentPosition(preview.getByText("First role"))
    & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("renders the translated content without replacing the English editor fields", () => {
  render(<Workspace />);
  const english = screen.getByRole("button", { name: "English" });
  const spanish = screen.getByRole("button", { name: "Español" });
  expect(english.getAttribute("aria-pressed")).toBe("true");
  expect(spanish.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(spanish);
  expect(english.getAttribute("aria-pressed")).toBe("false");
  expect(spanish.getAttribute("aria-pressed")).toBe("true");
  const preview = within(screen.getByRole("region", { name: "Live preview" }));
  expect(preview.getByText("Primer cargo")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Edit First role, entry 1" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Preview PDF" }) as HTMLButtonElement).disabled).toBe(false);
});

it("adds and removes individual skills and updates a language level in both previews", () => {
  render(<Workspace />);
  const skills = within(screen.getByRole("region", { name: "Technical skills" }));
  const languages = within(screen.getByRole("region", { name: "Languages" }));
  const preview = within(screen.getByRole("region", { name: "Live preview" }));
  fireEvent.change(skills.getByLabelText("Skill"), { target: { value: "TypeScript" } });
  fireEvent.change(skills.getByLabelText("Category (optional)"), { target: { value: "Languages" } });
  fireEvent.click(skills.getByRole("button", { name: "Add skill" }));
  const category = preview.getByText("Languages:", { selector: "strong" });
  expect(category.parentElement?.textContent).toBe("Languages: TypeScript");
  fireEvent.click(skills.getByRole("button", { name: "Remove skill TypeScript from Languages" }));
  expect(preview.queryByText("Languages:", { selector: "strong" })).toBeNull();

  fireEvent.change(languages.getByLabelText("Language"), { target: { value: "French" } });
  fireEvent.change(languages.getByLabelText("Proficiency level"), { target: { value: "A2" } });
  fireEvent.click(languages.getByRole("button", { name: "Add language" }));
  expect(preview.getByText("French: A2")).toBeTruthy();
  fireEvent.change(languages.getByLabelText("Level for French"), { target: { value: "B1" } });
  expect(preview.getByText("French: B1")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Español" }));
  expect(preview.getByText("Francés: B1")).toBeTruthy();
  fireEvent.click(languages.getByRole("button", { name: "Remove language French" }));
  expect(preview.queryByText("Francés: B1")).toBeNull();
});
