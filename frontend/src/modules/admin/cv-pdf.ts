import { jsPDF } from "jspdf";
import type { CvEntry, StudioDraft } from "./draft";
import type { ProfileLink } from "@/modules/portfolio/model";
import { cvLabels, cvProjects, spokenLanguageLine, type CvLanguage } from "./cv-language";
import { cvContact, cvContactIcons } from "./cv-contact";

const MARGIN = 15;
const SECTION_LEFT = 39;
const BLUE = "#316cad";

export function cvFilename(name: string, language: CvLanguage = "en"): string {
  const slug = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 65);
  return `${slug || "portfolio"}-cv${language === "es" ? "-es" : ""}.pdf`;
}

function pdfText(value: string): string {
  const normalized = value.trim().normalize("NFC").replace(/\r\n?/g, "\n").replace(/\t/g, " ");
  if (/[^\n\x20-\x7e\xa0-\xff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u2013-\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u20ac]/u.test(normalized)) {
    throw new Error("The PDF font does not support one or more characters. Remove emoji or unsupported symbols and try again.");
  }
  return normalized;
}

export function buildCvPdf(draft: StudioDraft, links: readonly ProfileLink[], language: CvLanguage = "en"): jsPDF {
  const { cv } = draft;
  const labels = cvLabels[language];
  const name = pdfText(cv.name);
  if (!name) throw new Error("Enter the name to display on the CV.");
  const document = new jsPDF({ unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  const right = document.internal.pageSize.getWidth() - MARGIN;
  const bottom = document.internal.pageSize.getHeight() - MARGIN;
  let y = 22;
  document.setProperties({ title: `${name} — CV`, author: name });
  document.setLineHeightFactor(1.25);

  function reserve(height: number) {
    if (y + height > bottom) {
      document.addPage();
      y = 22;
    }
  }

  function write(value: string, size = 10, face = "normal", x = SECTION_LEFT) {
    const height = size * 0.43;
    document.setFont("helvetica", face);
    document.setFontSize(size);
    const lines = document.splitTextToSize(pdfText(value), right - x) as string[];
    if (lines.length <= 5) reserve(lines.length * height);
    for (const line of lines) {
      reserve(height);
      if (line) document.text(line, x, y);
      y += height;
    }
  }

  function heading(label: string) {
    reserve(22);
    y += 4;
    document.setFillColor(BLUE);
    document.rect(MARGIN, y - 2.2, SECTION_LEFT - MARGIN - 3, 1.4, "F");
    document.setTextColor(BLUE);
    write(label, 14);
    document.setTextColor("#171717");
    y += 1;
  }

  const headerWidth = 120;
  document.setTextColor("#6b6b6b");
  document.setFont("helvetica", "normal");
  document.setFontSize(31);
  const nameLines = document.splitTextToSize(name, headerWidth) as string[];
  document.text(nameLines, MARGIN, y);
  y += nameLines.length * 12;
  if (cv.headline.trim()) {
    document.setFont("helvetica", "italic");
    document.setFontSize(14);
    const title = document.splitTextToSize(pdfText(cv.headline), headerWidth) as string[];
    document.text(title, MARGIN, y);
    y += title.length * 6;
  }

  document.setFont("helvetica", "italic");
  document.setFontSize(9);
  document.setDrawColor("#6b6b6b");
  document.setLineWidth(0.22);
  document.setLineCap("round");
  document.setLineJoin("round");
  let contactY = 17;
  const iconSize = 3.1;
  for (const { icon, label, url } of cvContact(cv, links)) {
    const lines = document.splitTextToSize(pdfText(label), right - MARGIN - headerWidth - iconSize - 4) as string[];
    for (const [index, line] of lines.entries()) {
      const x = right - document.getTextWidth(line);
      if (index === 0) {
        const iconX = x - iconSize - 1.4;
        document.path(cvContactIcons[icon].map(({ op, c }) => ({ op, c: c.map((value, i) =>
          (i % 2 === 0 ? iconX : contactY - 2.7) + value * iconSize / 24) }))).stroke();
      }
      if (url) document.textWithLink(line, x, contactY, { url });
      else document.text(line, x, contactY);
      contactY += 4.2;
    }
  }
  y = Math.max(y, contactY) + 5;
  document.setTextColor("#171717");
  if (cv.summary.trim()) {
    heading(labels.summary);
    write(cv.summary, 10, "normal", MARGIN);
  }

  function entries(label: string, values: CvEntry[]) {
    if (!values.length) return;
    heading(label);
    for (const entry of values) {
      reserve(18);
      if (entry.period.trim()) {
        document.setFont("helvetica", "normal");
        document.setFontSize(9);
        const lines = document.splitTextToSize(pdfText(entry.period), SECTION_LEFT - MARGIN - 3) as string[];
        document.text(lines, SECTION_LEFT - 3, y, { align: "right" });
      }
      write(entry.title, 10.7, "bold");
      const context = [entry.organization, entry.location].filter(value => value.trim()).join(", ");
      if (context) write(context, 9.2, "italic");
      for (const bullet of entry.bullets) {
        if (bullet.trim()) write(`• ${bullet}`, 9.5, "normal", SECTION_LEFT + 1);
      }
      if (entry.technologies.length) write(`${labels.technologies}: ${entry.technologies.join(", ")}`, 9.1, "italic");
      y += 2;
    }
  }

  entries(labels.experience, cv.experience);
  entries(labels.selectedProjects, cvProjects(draft));
  entries(labels.education, cv.education);
  entries(labels.training, cv.training);
  if (cv.skills.length) {
    heading(labels.skills);
    const fontSize = 9.5;
    const width = right - SECTION_LEFT;
    for (const { category, names } of cv.skills) {
      const skills = names.join(", ");
      if (!category) {
        write(skills, fontSize);
        continue;
      }
      document.setFont("helvetica", "bold");
      document.setFontSize(fontSize);
      const title = pdfText(`${category}:`);
      const indent = document.getTextWidth(title) + document.getTextWidth(" ");
      if (indent > width * 0.6 || title.includes("\n")) {
        write(title, fontSize, "bold");
        write(skills, fontSize);
        continue;
      }
      document.setFont("helvetica", "normal");
      const lines = document.splitTextToSize(pdfText(skills), width, { textIndent: indent }) as string[];
      const height = fontSize * 0.43;
      reserve(Math.min(lines.length, 2) * height);
      document.setFont("helvetica", "bold");
      document.text(title, SECTION_LEFT, y);
      document.setFont("helvetica", "normal");
      for (const [index, line] of lines.entries()) {
        reserve(height);
        if (line) document.text(line, SECTION_LEFT + (index === 0 ? indent : 0), y);
        y += height;
      }
    }
  }
  if (cv.languages.length) {
    heading(labels.languages);
    for (const entry of cv.languages) write(spokenLanguageLine(entry, language), 9.5);
  }
  const pages = document.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    document.setPage(i);
    document.setFont("helvetica", "italic");
    document.setFontSize(9);
    document.setTextColor("#6b6b6b");
    document.text(`${i}/${pages}`, right, bottom + 7, { align: "right" });
  }
  return document;
}
