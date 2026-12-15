import Link from "next/link";
import type { Profile, SelectedProject } from "@/modules/portfolio/model";
import { getProjectPresentation } from "@/modules/portfolio/project-presentation";
import { BrandMark } from "@/shared/brand/brand-mark";
import type { AdminAccess } from "./access";
import type { CvDraft, StudioDraft } from "./draft";
import { StudioEditor } from "./studio-editor";
import styles from "./dashboard.module.css";

interface AdminDashboardProps {
  readonly access: Exclude<AdminAccess, "denied">;
  readonly profile: Profile | null;
  readonly projects: readonly SelectedProject[] | null;
  readonly localCv: CvDraft | null;
  readonly canSaveCv: boolean;
  readonly translations: [string, string][];
  readonly children: React.ReactNode;
}

export function AdminDashboard({ access, profile, projects, localCv, canSaveCv, translations, children }: AdminDashboardProps) {
  const initialDraft: StudioDraft = {
    version: 3,
    ...(translations.length > 0 ? { translations } : {}),
    projects: (projects ?? []).map(project => {
      const presentation = getProjectPresentation(project.slug);
      return {
        name: project.name,
        summary: project.summary,
        publishedSlug: project.slug,
        cover: presentation?.cover ?? "",
        coverAlt: presentation?.coverAlt ?? "",
      };
    }),
    cv: localCv ?? {
      name: profile?.name ?? "",
      headline: profile?.headline ?? "",
      summary: "",
      location: "",
      email: "",
      phone: "",
      experience: [],
      selectedProjects: [],
      education: [],
      training: [],
      skills: profile?.focusAreas.length ? [{ category: "", names: [...profile.focusAreas] }] : [],
      languages: [],
      includeProjects: true,
    },
  };
  return (
    <main className={styles.studio}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.mark}><BrandMark /></span>
          <span>Portfolio Studio</span>
        </div>
        <Link className={styles.publicLink} href="/">View portfolio <span aria-hidden="true">↗</span></Link>
      </header>

      <div className={styles.workspace}>
        <header className={styles.intro}>
          <div>
            <p className={styles.eyebrow}>
              <span className={styles.statusDot} />
              {access === "local-preview" ? "Local preview" : "Owner workspace"}
            </p>
            <h1>Content studio</h1>
          </div>
        </header>

        {(profile === null || projects === null) &&
          <p className={styles.feedback} role="status">Published content could not be loaded in full. You can still open a saved draft.</p>}
        <StudioEditor initialDraft={initialDraft} links={profile?.links ?? []} localPreview={canSaveCv}
          cloudDraft={access === "owner" && process.env.PORTFOLIO_STAGE === "prod"} />
        {children}
      </div>
    </main>
  );
}
