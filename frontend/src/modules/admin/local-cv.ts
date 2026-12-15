import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { readCv, type CvDraft } from "./draft";

export const LOCAL_CV_MAX_BYTES = 640_000;

// The path is supplied by the workstation launcher, never by a request or build.
export async function readLocalCv(): Promise<CvDraft | null> {
  const filePath = process.env.PORTFOLIO_ADMIN_LOCAL_CV_PATH;
  if (!filePath) return null;
  try {
    const file = await readFile(filePath, "utf8");
    return Buffer.byteLength(file) <= LOCAL_CV_MAX_BYTES ? readCv(JSON.parse(file)) : null;
  } catch {
    return null;
  }
}

export async function saveLocalCv(cv: CvDraft): Promise<void> {
  const path = process.env.PORTFOLIO_ADMIN_LOCAL_CV_PATH;
  if (!path) throw new Error("Local CV storage is not configured.");
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(cv, null, 2), { encoding: "utf8", flag: "wx" });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export async function readLocalTranslations(): Promise<[string, string][]> {
  const filePath = process.env.PORTFOLIO_ADMIN_LOCAL_CV_PATH;
  if (!filePath) return [];
  try {
    const file = await readFile(`${filePath}.es.json`, "utf8");
    if (Buffer.byteLength(file) > LOCAL_CV_MAX_BYTES) return [];
    const pairs: unknown = JSON.parse(file);
    if (!Array.isArray(pairs)) return [];
    return pairs.filter((pair): pair is [string, string] =>
      Array.isArray(pair) && pair.length === 2
      && pair.every(text => typeof text === "string" && text.length <= 3000));
  } catch {
    return [];
  }
}
