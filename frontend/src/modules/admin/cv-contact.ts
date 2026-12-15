import type { ProfileLink } from "@/modules/portfolio/model";
import type { CvDraft } from "./draft";
import { cvLinks } from "./cv-links";

type IconCommand =
  | { op: "m" | "l"; c: [number, number] }
  | { op: "c"; c: [number, number, number, number, number, number] };

const move = (x: number, y: number): IconCommand => ({ op: "m", c: [x, y] });
const line = (x: number, y: number): IconCommand => ({ op: "l", c: [x, y] });
const curve = (...c: [number, number, number, number, number, number]): IconCommand => ({ op: "c", c });

export const cvContactIcons = {
  location: [move(12, 21), curve(8, 17, 5, 14, 5, 10), curve(5, 1, 19, 1, 19, 10),
    curve(19, 14, 16, 17, 12, 21), move(12, 9), curve(9, 9, 9, 13, 12, 13), curve(15, 13, 15, 9, 12, 9)],
  phone: [move(7, 3), line(17, 3), line(17, 21), line(7, 21), line(7, 3), move(11, 18), line(13, 18)],
  email: [move(3, 6), line(21, 6), line(21, 18), line(3, 18), line(3, 6), move(3, 7), line(12, 13), line(21, 7)],
  portfolio: [move(3, 4), line(21, 4), line(21, 16), line(3, 16), line(3, 4),
    move(12, 16), line(12, 20), move(8, 20), line(16, 20)],
  linkedin: [move(5, 9), line(5, 20), move(5, 4), line(5, 5), move(10, 20), line(10, 9),
    move(10, 13), curve(10, 8, 19, 8, 19, 13), line(19, 20)],
  github: [move(8, 21), curve(4, 20, 2, 16, 2, 12), curve(2, 6, 6, 2, 12, 2), curve(18, 2, 22, 6, 22, 12),
    curve(22, 16, 20, 20, 16, 21), line(16, 18), curve(16, 16, 15, 16, 15, 16),
    curve(19, 15, 20, 12, 17, 9), line(17, 6), line(14, 8), line(10, 8), line(7, 6), line(7, 9),
    curve(4, 12, 5, 15, 9, 16), curve(8, 16, 8, 18, 8, 19), line(8, 21)],
} satisfies Record<string, IconCommand[]>;

type ContactItem = { icon: keyof typeof cvContactIcons; label: string; url?: string };

export function cvContact(cv: Pick<CvDraft, "location" | "phone" | "email">, links: readonly ProfileLink[]): ContactItem[] {
  const fields = ["location", "phone", "email"] as const;
  return [...fields.flatMap(icon => cv[icon].trim() ? [{ icon, label: cv[icon].trim() }] : []), ...cvLinks(links)];
}
