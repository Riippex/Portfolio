import type { ProfileLink } from "@/modules/portfolio/model";

export function cvLinks(profileLinks: readonly ProfileLink[]) {
  return [
    { url: "https://rafaelpatinodiaz.com/", label: "rafaelpatinodiaz.com", icon: "portfolio" as const },
    ...profileLinks.map(({ url, platform }) => ({
      url,
      label: platform === "github" ? "GitHub" : "LinkedIn",
      icon: platform,
    })),
  ];
}
