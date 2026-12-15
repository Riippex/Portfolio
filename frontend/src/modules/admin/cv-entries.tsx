"use client";

import { useEffect, useId, useRef, useState } from "react";
import { emptyCvEntry, MAX_CV_BULLET, MAX_CV_BULLETS, MAX_CV_ENTRIES, MAX_CV_TECHNOLOGIES,
  MAX_CV_TECHNOLOGY, MAX_TITLE, type CvEntry } from "./draft";
import styles from "./dashboard.module.css";

export function moveEntry(entries: CvEntry[], from: number, to: number): CvEntry[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0
    || from >= entries.length || to >= entries.length || from === to) return entries;
  const next = [...entries];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

export function CvEntries({ label, singular, entries, onChange, onDragEntry, onDragEnd }: {
  label: string;
  singular: string;
  entries: CvEntry[];
  onChange: (value: CvEntry[]) => void;
  onDragEntry: (index: number) => void;
  onDragEnd: () => void;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const [value, setValue] = useState(emptyCvEntry);
  const [technology, setTechnology] = useState("");
  const [remove, setRemove] = useState(false);
  const dragFrom = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (editing !== null && !dialog.current?.open) {
      dialog.current?.showModal();
      titleInput.current?.focus();
    }
  }, [editing]);

  function edit(index: number) {
    setValue(entries[index] ?? emptyCvEntry());
    setTechnology("");
    setRemove(false);
    setEditing(index);
  }

  function technologies() {
    const next = technology.trim();
    return next && value.technologies.length < MAX_CV_TECHNOLOGIES
      && !value.technologies.some(item => item.toLowerCase() === next.toLowerCase())
      ? [...value.technologies, next] : value.technologies;
  }

  function commit() {
    if (editing === null || !value.title.trim()) return;
    const next = [...entries];
    next[editing] = {
      title: value.title.trim(),
      organization: value.organization.trim(),
      period: value.period.trim(),
      location: value.location.trim(),
      bullets: value.bullets.map(line => line.trim()).filter(Boolean),
      technologies: technologies(),
    };
    onChange(next);
    dialog.current?.close();
  }

  return (
    <section className={styles.cvGroup} aria-labelledby={`${id}-group`}>
      <div className={styles.cvGroupHead}>
        <h3 id={`${id}-group`}>{label}</h3>
        <button type="button" className={styles.action} disabled={entries.length >= MAX_CV_ENTRIES}
          onClick={() => edit(entries.length)}>Add {singular}</button>
      </div>
      {entries.length === 0 && <p>No entries yet.</p>}
      <ol className={styles.cvCards}>
        {entries.map((entry, index) => (
          <li key={index} className={styles.cvCard}
            onDragOver={event => { if (dragFrom.current !== null) event.preventDefault(); }}
            onDrop={event => {
              if (dragFrom.current === null) return;
              event.preventDefault();
              onChange(moveEntry(entries, dragFrom.current, index));
              dragFrom.current = null;
            }}>
            <div className={styles.cvCardContent}>
              <span className={styles.dragHandle} draggable={entries.length > 1} aria-hidden="true" title="Drag to reorder"
                onDragStart={event => {
                  dragFrom.current = index;
                  onDragEntry(index);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", String(index));
                }} onDragEnd={() => { dragFrom.current = null; onDragEnd(); }}>⠿</span>
              <div>
                <strong>{entry.title}</strong>
                <p>{[entry.organization, entry.period, entry.location].filter(Boolean).join(" · ")}</p>
                {entry.technologies.length > 0 && <p>{entry.technologies.join(", ")}</p>}
              </div>
            </div>
            <div className={styles.controls}>
              <button type="button" disabled={index === 0} onClick={() => onChange(moveEntry(entries, index, index - 1))}
                aria-label={`Move ${entry.title}, entry ${index + 1}, up`}>↑</button>
              <button type="button" disabled={index === entries.length - 1} onClick={() => onChange(moveEntry(entries, index, index + 1))}
                aria-label={`Move ${entry.title}, entry ${index + 1}, down`}>↓</button>
              <button type="button" onClick={() => edit(index)} aria-label={`Edit ${entry.title}, entry ${index + 1}`}>Edit</button>
            </div>
          </li>
        ))}
      </ol>
      <dialog ref={dialog} className={styles.cvDialog} aria-labelledby={`${id}-dialog`} onClose={() => setEditing(null)}>
        {editing !== null && (
          <form className={styles.form} onSubmit={event => { event.preventDefault(); commit(); }}>
            <h3 id={`${id}-dialog`}>{editing === entries.length ? "Add" : "Edit"} {singular}</h3>
            <label>Title
              <input ref={titleInput} required maxLength={MAX_TITLE} value={value.title}
                onChange={event => setValue({ ...value, title: event.target.value })} />
            </label>
            {([
              ["organization", "Company or institution", MAX_TITLE],
              ["period", "Dates", 40],
              ["location", "Location or work arrangement", MAX_TITLE],
            ] as const).map(([key, field, limit]) => (
              <label key={key}>{field}<input value={value[key]} maxLength={limit}
                onChange={event => setValue({ ...value, [key]: event.target.value })} /></label>
            ))}
            <fieldset className={styles.cvFieldset}>
              <legend>Responsibilities or highlights</legend>
              {value.bullets.map((line, index) => (
                <div key={index} className={styles.cvListRow}>
                  <textarea rows={2} aria-label={`Highlight ${index + 1}`} maxLength={MAX_CV_BULLET} value={line}
                    onChange={event => setValue({ ...value, bullets: value.bullets.map((item, i) => i === index ? event.target.value : item) })} />
                  <button type="button" className={styles.action} aria-label={`Remove highlight ${index + 1}`}
                    onClick={() => setValue({ ...value, bullets: value.bullets.filter((_, i) => i !== index) })}>×</button>
                </div>
              ))}
              <button type="button" className={styles.action} disabled={value.bullets.length >= MAX_CV_BULLETS}
                onClick={() => setValue({ ...value, bullets: [...value.bullets, ""] })}>Add highlight</button>
            </fieldset>
            {(singular === "experience" || singular === "CV project") && (
              <fieldset className={styles.cvFieldset}>
                <legend>Technologies</legend>
                <div className={styles.controls}>
                  {value.technologies.map((item, index) => (
                    <button type="button" key={index} aria-label={`Remove ${item}`}
                      onClick={() => setValue({ ...value, technologies: value.technologies.filter((_, i) => i !== index) })}>{item} ×</button>
                  ))}
                </div>
                <div className={styles.cvListRow}>
                  <input aria-label="Technology name" value={technology} maxLength={MAX_CV_TECHNOLOGY}
                    onChange={event => setTechnology(event.target.value)}
                    onKeyDown={event => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      setValue({ ...value, technologies: technologies() });
                      setTechnology("");
                    }} />
                  <button type="button" className={styles.action} disabled={!technology.trim() || value.technologies.length >= MAX_CV_TECHNOLOGIES}
                    onClick={() => { setValue({ ...value, technologies: technologies() }); setTechnology(""); }}>Add technology</button>
                </div>
              </fieldset>
            )}
            <div className={styles.controls}>
              <button type="submit" className={styles.primary} disabled={!value.title.trim()}>Save entry</button>
              <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
              {editing < entries.length && <button type="button" onClick={() => setRemove(!remove)}>Remove entry</button>}
            </div>
            {remove && <p>Remove this entry from the draft? <button className={styles.action} type="button"
              onClick={() => { onChange(entries.filter((_, index) => index !== editing)); dialog.current?.close(); }}>Confirm removal</button></p>}
          </form>
        )}
      </dialog>
    </section>
  );
}
