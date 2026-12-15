"use client";

import { useId, useState } from "react";
import { proficiencyLabel } from "./cv-language";
import {
  MAX_CV_LIST_ITEMS, MAX_TITLE, proficiencyLevels, type CvSkillGroup, type CvSpokenLanguage,
  type ProficiencyLevel,
} from "./draft";
import styles from "./dashboard.module.css";

function LanguageLevel({ label, hideLabel, value, onChange }: {
  label: string; hideLabel?: boolean; value: ProficiencyLevel; onChange: (level: ProficiencyLevel) => void;
}) {
  return <label><span className={hideLabel ? styles.visuallyHidden : undefined}>{label}</span>
    <select value={value} onChange={event => onChange(proficiencyLevels.find(level => level === event.target.value) ?? "")}>
      <option value="">Select level</option>
      {proficiencyLevels.map(level => <option key={level} value={level}>{proficiencyLabel(level, "en")}</option>)}
    </select>
  </label>;
}

export function CvSkills({ skills, languages, onSkillsChange, onLanguagesChange }: {
  skills: CvSkillGroup[];
  languages: CvSpokenLanguage[];
  onSkillsChange: (skills: CvSkillGroup[]) => void;
  onLanguagesChange: (languages: CvSpokenLanguage[]) => void;
}) {
  const id = useId();
  const [skill, setSkill] = useState("");
  const [category, setCategory] = useState("");
  const [language, setLanguage] = useState("");
  const [level, setLevel] = useState<ProficiencyLevel>("");
  const normalizedCategory = category.trim().toLowerCase();
  const groupIndex = skills.findIndex(group => group.category.toLowerCase() === normalizedCategory);
  const skillName = skill.trim();
  const languageName = language.trim();
  const canAddSkill = skillName !== "" && skills.reduce((count, group) => count + group.names.length, 0) < MAX_CV_LIST_ITEMS
    && !skills[groupIndex]?.names.some(name => name.toLowerCase() === skillName.toLowerCase());
  const canAddLanguage = languageName !== "" && level !== "" && languages.length < MAX_CV_LIST_ITEMS
    && !languages.some(entry => entry.name.toLowerCase() === languageName.toLowerCase());

  function addSkill() {
    if (!canAddSkill) return;
    const groups = [...skills];
    const group = groups[groupIndex];
    if (group) groups[groupIndex] = { ...group, names: [...group.names, skillName] };
    else groups.push({ category: category.trim(), names: [skillName] });
    onSkillsChange(groups);
    setSkill("");
  }

  return <>
    <section className={styles.cvGroup} aria-labelledby={`${id}-skills`}>
      <div className={styles.cvGroupHead}><h3 id={`${id}-skills`}>Technical skills</h3></div>
      {skills.map((group, groupIndex) => <div className={`${styles.cvCard} ${styles.cvSkillGroup}`} key={groupIndex}>
        {group.category && <h4>{group.category}</h4>}
        <ul className={styles.cvSkillTags}>
          {group.names.map((name, index) => <li key={index}>
            <button type="button" aria-label={`Remove skill ${name}${group.category ? ` from ${group.category}` : ""}`}
              onClick={() => onSkillsChange(skills.map((item, i) => i === groupIndex
                ? { ...item, names: item.names.filter((_, j) => j !== index) } : item).filter(item => item.names.length))}>
              {name} <span aria-hidden="true">×</span>
            </button>
          </li>)}
        </ul>
      </div>)}
      <form className={styles.cvQuickAdd} onSubmit={event => { event.preventDefault(); addSkill(); }}>
        <label>Skill<input value={skill} maxLength={MAX_TITLE} onChange={event => setSkill(event.target.value)} /></label>
        <label>Category (optional)<input list={`${id}-categories`} value={category} maxLength={MAX_TITLE}
          onChange={event => setCategory(event.target.value)} /></label>
        <datalist id={`${id}-categories`}>
          {skills.filter(group => group.category).map((group, index) => <option key={index} value={group.category} />)}
        </datalist>
        <div className={styles.cvGroupHead}>
          <button type="submit" className={styles.action} disabled={!canAddSkill}>Add skill</button>
        </div>
      </form>
    </section>
    <section className={styles.cvGroup} aria-labelledby={`${id}-languages`}>
      <div className={styles.cvGroupHead}><h3 id={`${id}-languages`}>Languages</h3></div>
      {languages.length > 0 && <ul className={styles.cvCards}>
        {languages.map((entry, index) => <li className={`${styles.cvCard} ${styles.cvLanguageRow}`} key={index}>
          <div><strong>{entry.name}</strong>{entry.note && <p>{entry.note}</p>}</div>
          <LanguageLevel label={`Level for ${entry.name}`} hideLabel value={entry.level} onChange={next =>
            onLanguagesChange(languages.map((item, i) => i === index ? { ...item, level: next } : item))} />
          <div className={styles.controls}>
            <button type="button" aria-label={`Remove language ${entry.name}`}
              onClick={() => onLanguagesChange(languages.filter((_, i) => i !== index))}>×</button>
          </div>
        </li>)}
      </ul>}
      <form className={styles.cvQuickAdd} onSubmit={event => {
        event.preventDefault();
        if (!canAddLanguage) return;
        onLanguagesChange([...languages, { name: languageName, level, note: "" }]);
        setLanguage("");
        setLevel("");
      }}>
        <label>Language<input value={language} maxLength={MAX_TITLE} onChange={event => setLanguage(event.target.value)} /></label>
        <LanguageLevel label="Proficiency level" value={level} onChange={setLevel} />
        <div className={styles.cvGroupHead}>
          <button type="submit" className={styles.action} disabled={!canAddLanguage}>Add language</button>
        </div>
      </form>
    </section>
  </>;
}
