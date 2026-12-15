import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getAdminAccess } from "@/modules/admin/access";
import { AdminDashboard } from "@/modules/admin/dashboard";
import { readLocalCv, readLocalTranslations } from "@/modules/admin/local-cv";
import { getProfile, getSelectedProjects } from "@/modules/portfolio/api";

export const metadata: Metadata = {
  title: "Portfolio Studio",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const access = await getAdminAccess(await headers(), process.env);
  if (access === "denied") notFound();

  const [profile, projects, localCv, translations] = await Promise.all([
    getProfile(), getSelectedProjects(), access === "local-preview" ? readLocalCv() : null,
    access === "local-preview" ? readLocalTranslations() : [],
  ]);

  return (
    <AdminDashboard
      access={access}
      profile={profile.ok ? profile.data : null}
      projects={projects.ok ? projects.data : null}
      localCv={localCv}
      canSaveCv={access === "local-preview" && !!process.env.PORTFOLIO_ADMIN_LOCAL_CV_PATH}
      translations={translations}
    >{children}</AdminDashboard>
  );
}
