"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import type { ProfileLink } from "@/modules/portfolio/model";
import {
  downloadFile, MAX_CV_TRANSLATIONS, MAX_CV_TRANSLATION_TEXT, MAX_DESCRIPTION, MAX_TITLE, type CvDraft, type StudioDraft,
} from "./draft";
import { CvEntries, moveEntry } from "./cv-entries";
import { cvLabels, cvProjects, cvSections, localizeCv, spokenLanguageLine, translateCvOnDevice, type CvLanguage, type CvSection } from "./cv-language";
import { CvSkills } from "./cv-skills";
import { cvContact, cvContactIcons } from "./cv-contact";
import styles from "./dashboard.module.css";

const groups = {
  experience: "experience",
  selectedProjects: "CV project",
  education: "education entry",
  training: "training entry",
};
const fields = [
  ["name", "Name", MAX_TITLE], ["headline", "Professional title", MAX_TITLE],
  ["location", "Location", MAX_TITLE], ["email", "Email for CV", 254], ["phone", "Phone for CV", 40],
] as const;
const previewLanguages = [["en", "English"], ["es", "Español"]] as const;

export function CvWorkspace({ draft, links, canSave, translations, onChange, onTranslationsChange }: {
  draft: StudioDraft; links: readonly ProfileLink[]; canSave: boolean;
  translations: [string, string][]; onChange: (cv: CvDraft) => void;
  onTranslationsChange?: (translations: [string, string][]) => void;
}) {
  const [language, setLanguage] = useState<CvLanguage>("en");
  const [dictionary, setDictionary] = useState(() => new Map(translations));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [dragging, setDragging] = useState<{ section: CvSection; index: number } | null>(null);
  const [preview, setPreview] = useState<{ blob: Blob; url: string; filename: string } | null>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const source = draft.cv;
  const translated = language === "es" ? localizeCv(draft, dictionary) : { draft, missing: 0 };
  const cv = translated.draft.cv;
  const labels = cvLabels[language];
  const previewProjects = cvProjects(translated.draft);
  const update = <K extends keyof CvDraft>(key: K, value: CvDraft[K]) => onChange({ ...source, [key]: value });

  useEffect(() => {
    if (preview && !modal.current?.open) modal.current?.showModal();
    return () => { if (preview) URL.revokeObjectURL(preview.url); };
  }, [preview]);

  async function chooseLanguage(next: CvLanguage) {
    setLanguage(next);
    setMessage(undefined);
    if (next === "en" || localizeCv(draft, dictionary).missing === 0) return;
    setBusy(true);
    try {
      const next = await translateCvOnDevice(draft, dictionary);
      setDictionary(next);
      if (next.size <= MAX_CV_TRANSLATIONS && [...next].every(pair => pair.every(text => text.length <= MAX_CV_TRANSLATION_TEXT))) {
        onTranslationsChange?.([...next]);
      }
    }
    catch (error) { setMessage({ text: error instanceof Error ? error.message : "Local translation failed. Try again.", error: true }); }
    finally { setBusy(false); }
  }

  async function save() {
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch("/admin/cv/save", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(source),
      });
      if (!response.ok) throw new Error();
      setMessage({ text: "CV saved on this computer." });
    } catch { setMessage({ text: "Could not save the CV. Download a draft to keep your edits.", error: true }); }
    finally { setBusy(false); }
  }

  async function openPreview() {
    setBusy(true);
    setMessage(undefined);
    try {
      const { buildCvPdf, cvFilename } = await import("./cv-pdf");
      const blob = buildCvPdf(translated.draft, links, language).output("blob");
      setPreview({ blob, url: URL.createObjectURL(blob), filename: cvFilename(cv.name, language) });
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : "Could not generate the PDF.", error: true }); }
    finally { setBusy(false); }
  }

  function acceptDrop(event: DragEvent, section: CvSection, position: number) {
    if (!dragging || dragging.section !== section) return;
    event.preventDefault();
    const from = dragging.index;
    update(section, moveEntry(source[section], from, position > from ? position - 1 : position));
    setDragging(null);
  }

  function dropSlot(section: CvSection, position: number) {
    if (dragging?.section !== section) return null;
    return <div className={styles.dropSlot} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}
      onDrop={event => acceptDrop(event, section, position)}>Drop here</div>;
  }

  return (
    <section className={styles.cvWorkspace} aria-label="CV workspace">
      <div className={styles.cvToolbar}>
        <div className={`${styles.controls} ${styles.cvLanguage}`} role="group" aria-label="CV language">
          {previewLanguages.map(([code, label]) => <button key={code} type="button" lang={code}
            aria-pressed={language === code} disabled={busy} onClick={() => chooseLanguage(code)}>{label}</button>)}
        </div>
        <div className={styles.controls}>
          {canSave && <button type="button" disabled={busy} onClick={save}>Save CV</button>}
          <button type="button" className={styles.primary} onClick={openPreview}
            disabled={busy || !cv.name.trim() || translated.missing > 0}>Preview PDF</button>
        </div>
      </div>
      {message && <p className={styles.feedback} role={message.error ? "alert" : "status"}>{message.text}</p>}
      {language === "es" && translated.missing > 0 && (
        <p className={styles.feedback} role="status">
          {busy ? "Translating on this device…" : "Some text is still in English. Translate the new text before exporting in Spanish."}
          {!busy && <> <button type="button" className={styles.action} onClick={() => chooseLanguage("es")}>Translate new text</button></>}
        </p>
      )}
      <div className={styles.cvColumns}>
        <section className={styles.profile} aria-labelledby="cv-editor-heading">
          <div className={styles.sectionHeading}><h2 id="cv-editor-heading">CV content</h2></div>
          <div className={styles.form}>
            <details className={styles.cvDetails}>
              <summary>Personal details</summary>
              <div className={styles.cvFields}>
                {fields.map(([key, label, limit]) => (
                  <label key={key}>{label}<input maxLength={limit} value={source[key]}
                    onChange={event => update(key, event.target.value)} /></label>
                ))}
                <label>Summary<textarea rows={4} maxLength={MAX_DESCRIPTION} value={source.summary}
                  onChange={event => update("summary", event.target.value)} /></label>
              </div>
            </details>
            {cvSections.map(section => (
              <CvEntries key={section} label={cvLabels.en[section]} singular={groups[section]} entries={source[section]}
                onChange={entries => update(section, entries)} onDragEntry={index => setDragging({ section, index })}
                onDragEnd={() => setDragging(null)} />
            ))}
            <CvSkills skills={source.skills} languages={source.languages}
              onSkillsChange={skills => update("skills", skills)} onLanguagesChange={languages => update("languages", languages)} />
            <label className={styles.choice}>
              <input type="checkbox" checked={source.includeProjects}
                onChange={event => update("includeProjects", event.target.checked)} /> Also include portfolio projects
            </label>
          </div>
        </section>

        <section className={styles.cvPreviewPane} aria-labelledby="cv-live-heading">
          <div className={styles.sectionHeading}><h2 id="cv-live-heading">Live preview</h2></div>
          <article className={styles.cvPaper} lang={language} translate="no">
            <header className={styles.cvPaperHead}>
              <div><h3>{cv.name}</h3><p>{cv.headline}</p></div>
              <ul className={styles.cvContact}>
                {cvContact(cv, links).map(({ icon, label, url }, index) => <li key={index}>
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d={cvContactIcons[icon].map(({ op, c }) => `${op.toUpperCase()}${c.join(" ")}`).join(" ")} />
                  </svg>
                  {url ? <a href={url} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>}
                </li>)}
              </ul>
            </header>
            {cv.summary.trim() && <section><h4>{labels.summary}</h4><p>{cv.summary}</p></section>}
            {cvSections.map(section => {
              const entries = section === "selectedProjects" ? previewProjects : cv[section];
              if (entries.length === 0) return null;
              return <section key={section}>
                <h4>{labels[section]}</h4>
                {entries.map((entry, index) => <div key={index}>
                  {index < source[section].length && dropSlot(section, index)}
                  <div className={styles.cvPaperEntry}>
                    <span>{entry.period}</span>
                    <div><strong>{entry.title}</strong>
                      <p>{[entry.organization, entry.location].filter(Boolean).join(", ")}</p>
                      {entry.bullets.length > 0 && <ul>{entry.bullets.map((bullet, i) => <li key={i}>{bullet}</li>)}</ul>}
                      {entry.technologies.length > 0 && <p>{labels.technologies}: {entry.technologies.join(", ")}</p>}
                    </div>
                  </div>
                  {index === source[section].length - 1 && dropSlot(section, index + 1)}
                </div>)}
              </section>;
            })}
            {cv.skills.length > 0 && <section><h4>{labels.skills}</h4>
              {cv.skills.map(({ category, names }, index) => <p key={index}>
                {category && <><strong>{category}:</strong>{" "}</>}{names.join(", ")}
              </p>)}
            </section>}
            {cv.languages.length > 0 && <section><h4>{labels.languages}</h4>
              {cv.languages.map((entry, index) => <p key={index}>{spokenLanguageLine(entry, language)}</p>)}
            </section>}
          </article>
        </section>
      </div>
      <dialog ref={modal} className={styles.pdfDialog} aria-labelledby="cv-final-heading" onClose={() => setPreview(null)}>
        {preview && <>
          <header className={styles.sectionHeading}>
            <h2 id="cv-final-heading">PDF preview</h2>
            <div className={styles.controls}>
              <button className={styles.primary} type="button" onClick={() => downloadFile(preview.blob, preview.filename)}>Download PDF</button>
              <button type="button" onClick={() => modal.current?.close()}>Close</button>
            </div>
          </header>
          <iframe title="Final CV PDF" src={preview.url} />
        </>}
      </dialog>
    </section>
  );
}
