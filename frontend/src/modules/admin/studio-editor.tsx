"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import type { ProfileLink } from "@/modules/portfolio/model";
import { usePathname } from "next/navigation";
import { CvWorkspace } from "./cv-workspace";
import {
  downloadFile, MAX_DESCRIPTION, MAX_DRAFT_BYTES, MAX_PROJECTS, MAX_TITLE,
  parseDraft, prepareCover, type CvDraft, type ProjectDraft, type StudioDraft,
} from "./draft";
import styles from "./dashboard.module.css";

const emptyProject: ProjectDraft = { name: "", summary: "", cover: "", coverAlt: "", publishedSlug: null };

export function StudioEditor({ initialDraft, links, localPreview, cloudDraft }: {
  initialDraft: StudioDraft;
  links: readonly ProfileLink[];
  localPreview: boolean;
  cloudDraft: boolean;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [draftRevision, setDraftRevision] = useState(0);
  const [cloudVersion, setCloudVersion] = useState<string | null | undefined>(undefined);
  const [loadingCloud, setLoadingCloud] = useState(cloudDraft);
  const [selected, setSelected] = useState<number | null>(null);
  const [form, setForm] = useState<ProjectDraft>(emptyProject);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const editorOpen = selected !== null;
  const isCv = usePathname() === "/admin/cv";

  useEffect(() => {
    if (!cloudDraft) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/admin/draft", { cache: "no-store", redirect: "error", signal: controller.signal });
        if (response.status === 204) {
          setCloudVersion(null);
          return;
        }
        const version = response.headers.get("etag");
        if (!response.ok || !version) throw new Error();
        const stored = parseDraft(await response.text());
        if (!controller.signal.aborted) {
          setDraft(stored);
          setCloudVersion(version);
        }
      } catch {
        if (!controller.signal.aborted) setFeedback({ text: "The private cloud draft could not be loaded. Refresh to try again.", error: true });
      } finally {
        if (!controller.signal.aborted) setLoadingCloud(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [cloudDraft]);

  async function saveCloudDraft() {
    if (cloudVersion === undefined || busy || editorOpen) return;
    const body = JSON.stringify(draft);
    if (new Blob([body]).size > MAX_DRAFT_BYTES) {
      setFeedback({ text: "The draft exceeds the file limit. Reduce the size of its covers.", error: true });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (cloudVersion === null) headers.set("If-None-Match", "*");
      else headers.set("If-Match", cloudVersion);
      const response = await fetch("/admin/draft", {
        method: "PUT", headers, body, redirect: "error",
      });
      if (response.status === 412) {
        setFeedback({ text: "A newer draft is already saved. Download this copy before reloading to review that version.", error: true });
        return;
      }
      const next = response.headers.get("etag");
      if (response.status !== 204 || !next) throw new Error();
      setCloudVersion(next);
      setFeedback({ text: "Private draft saved." });
    } catch {
      setFeedback({ text: "The cloud draft could not be saved. Download a copy to keep your changes.", error: true });
    } finally {
      setBusy(false);
    }
  }

  function edit(index: number) {
    setForm(draft.projects[index] ?? emptyProject);
    setSelected(index);
    setFeedback(null);
  }

  function saveProject() {
    if (selected === null) return;
    const name = form.name.trim();
    const summary = form.summary.trim();
    if (!name || !summary || (form.cover && !form.coverAlt.trim())) {
      setFeedback({ text: "Enter a name, description and alternative text for the cover.", error: true });
      return;
    }
    const projects = [...draft.projects];
    projects[selected] = { ...form, name, summary, coverAlt: form.coverAlt.trim() };
    setDraft({ ...draft, projects });
    setSelected(null);
    setFeedback({ text: "Project updated in this draft." });
  }

  async function updateCover(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const cover = await prepareCover(file);
      setForm(current => ({ ...current, cover }));
      setFeedback(null);
    } catch {
      setFeedback({ text: "Choose a readable JPEG, PNG or WebP image up to 5 MB.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function openDraft(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > MAX_DRAFT_BYTES) throw new Error("The draft file is too large.");
      const loaded = parseDraft(await file.text());
      setDraft(loaded);
      setDraftRevision(current => current + 1);
      setFeedback({ text: "Draft opened." });
    } catch {
      setFeedback({ text: "This file could not be opened as a Portfolio Studio draft.", error: true });
    } finally {
      setBusy(false);
    }
  }

  function saveDraftFile() {
    const json = JSON.stringify(draft, null, 2);
    if (new Blob([json]).size > MAX_DRAFT_BYTES) {
      setFeedback({ text: "The draft exceeds the file limit. Reduce the size of its covers.", error: true });
      return;
    }
    downloadFile(new Blob([json], { type: "application/json" }), "portfolio-studio-draft.json");
    setFeedback({ text: "Draft downloaded. Use Open draft to continue later." });
  }

  if (loadingCloud) return <p className={styles.feedback} role="status">Loading your private draft…</p>;

  return (
    <div className={styles.editor}>
      <nav className={styles.studioTabs} aria-label="Studio navigation">
        <Link href="/admin" aria-current={isCv ? undefined : "page"}>Projects</Link>
        <Link href="/admin/cv" aria-current={isCv ? "page" : undefined}>CV</Link>
      </nav>
      <div className={styles.draftBar}>
        <div>
          <strong>Private draft</strong>
          <p>{cloudDraft ? "Save to resume on another device. Opening a file replaces the draft on screen."
            : "Download a copy to keep the whole draft. Opening a draft replaces the one on screen."}</p>
        </div>
        <div className={styles.controls}>
          {cloudDraft && <button className={styles.primary} type="button" onClick={saveCloudDraft}
            disabled={cloudVersion === undefined || busy || editorOpen}>Save private draft</button>}
          <button type="button" onClick={saveDraftFile} disabled={busy || editorOpen}>Download draft</button>
          <label className={styles.fileButton}>
            Open draft
            <input type="file" accept=".json,application/json" disabled={busy || editorOpen} onChange={openDraft} />
          </label>
        </div>
      </div>
      {feedback && <p className={styles.feedback} role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}

      {!isCv && <section className={styles.projects} aria-labelledby="studio-projects">
        <div className={styles.sectionHeading}>
          <h2 id="studio-projects">Projects</h2>
          <button className={styles.action} type="button" onClick={() => edit(draft.projects.length)}
            disabled={busy || editorOpen || draft.projects.length >= MAX_PROJECTS}>Add project</button>
        </div>
        {draft.projects.length === 0 && <p className={styles.empty}>Add a project to start the draft.</p>}
        <ul className={styles.projectList}>
          {draft.projects.map((project, index) => (
            <li key={project.publishedSlug ?? `draft-${index}`} className={styles.project}>
              <div className={styles.thumbnail}>
                {project.cover ? (
                  <Image src={project.cover} width={100} height={75} alt={project.coverAlt} unoptimized />
                ) : <span aria-hidden="true">{project.name.slice(0, 1)}</span>}
              </div>
              <div className={styles.projectCopy}>
                <h3>{project.name}</h3>
                <p>{project.summary}</p>
                {project.publishedSlug && <Link className={styles.textLink}
                  href={`/projects/${encodeURIComponent(project.publishedSlug)}`}>View published case study ↗</Link>}
              </div>
              <button type="button" className={styles.projectLink} aria-label={`Edit ${project.name}`}
                disabled={busy || editorOpen} onClick={() => edit(index)}>Edit</button>
            </li>
          ))}
        </ul>
        {editorOpen && (
          <form className={styles.form} onSubmit={event => { event.preventDefault(); if (!busy) saveProject(); }}>
            <h3>{selected === draft.projects.length ? "New project" : "Edit project"}</h3>
            <label>Project name
              <input required value={form.name} maxLength={MAX_TITLE}
                onChange={event => setForm({ ...form, name: event.target.value })} />
            </label>
            <label>Description
              <textarea required rows={4} value={form.summary} maxLength={MAX_DESCRIPTION}
                onChange={event => setForm({ ...form, summary: event.target.value })} />
            </label>
            <label>Cover image
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={updateCover} />
            </label>
            {form.cover && (
              <div className={styles.coverPreview}>
                <Image src={form.cover} width={100} height={75} alt="" unoptimized />
                <button type="button" className={styles.action} disabled={busy}
                  onClick={() => setForm({ ...form, cover: "", coverAlt: "" })}>Remove cover</button>
              </div>
            )}
            {form.cover && (
              <label>Cover alternative text
                <input required maxLength={240} value={form.coverAlt}
                  onChange={event => setForm({ ...form, coverAlt: event.target.value })} />
              </label>
            )}
            <div className={styles.controls}>
              <button type="submit" className={styles.primary} disabled={busy}>Apply to draft</button>
              <button type="button" disabled={busy} onClick={() => { setSelected(null); setFeedback(null); }}>Cancel</button>
            </div>
          </form>
        )}
      </section>}
      {isCv && <CvWorkspace key={draftRevision} draft={draft} links={links} canSave={localPreview} translations={draft.translations ?? []}
        onTranslationsChange={translations => setDraft(current => ({ ...current, translations }))}
        onChange={(cv: CvDraft) => setDraft(current => ({ ...current, cv }))} />}
    </div>
  );
}
