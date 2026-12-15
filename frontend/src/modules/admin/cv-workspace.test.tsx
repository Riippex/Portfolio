// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { CvWorkspace } from "./cv-workspace";
import { emptyCvEntry, type StudioDraft } from "./draft";

const starter: StudioDraft = {
  version: 2, projects: [],
  cv: {
    name: "Example Owner", headline: "", location: "", email: "", phone: "", summary: "",
    experience: [{ ...emptyCvEntry(), title: "First role" }, { ...emptyCvEntry(), title: "Second role" }],
    selectedProjects: [], education: [], training: [], skills: "", languages: "", includeProjects: false,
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
  fireEvent.click(screen.getByRole("button", { name: "Español" }));
  const preview = within(screen.getByRole("region", { name: "Live preview" }));
  expect(preview.getByText("Primer cargo")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Edit First role, entry 1" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Preview PDF" }) as HTMLButtonElement).disabled).toBe(false);
});
