interface ProjectPresentation {
  readonly cover: string;
  readonly coverAlt: string;
  readonly coverWidth: number;
  readonly coverHeight: number;
  readonly gallery: readonly { readonly src: string; readonly width: number; readonly height: number; readonly alt: string; readonly caption: string }[];
  readonly repositories: readonly { readonly label: string; readonly url: string }[];
  readonly website?: { readonly url: string; readonly label: string; readonly note?: string };
}

// Presentation links can change independently of the pinned source used to verify claims.
const projects = new Map<string, ProjectPresentation>([
  ["vextis", {
    cover: "/projects/vextis-platform.webp",
    coverAlt: "Vextis product introduction with an example order-to-cash workflow.",
    coverWidth: 1034,
    coverHeight: 907,
    gallery: [
      { src: "/projects/vextis-overview.webp", width: 1034, height: 907, alt: "Vextis Mission Control dashboard with sample workflows, operational metrics, and department charts.", caption: "Mission Control" },
      { src: "/projects/vextis-inventory.webp", width: 1034, height: 1648, alt: "Vextis inventory workspace with sample stock availability and reservations.", caption: "Inventory workspace" },
    ],
    repositories: [{ label: "GitHub", url: "https://github.com/Riippex/Vextis-ERP" }],
    website: { label: "Hosted demo", url: "https://vextis-erp.web.app/" },
  }],
  ["kinetiq-v", {
    cover: "/projects/kinetiq-overview.webp",
    coverAlt: "Kinetiq V home screen introducing its connected movement coach and sample athlete context.",
    coverWidth: 1265,
    coverHeight: 712,
    gallery: [
      { src: "/projects/kinetiq-routine.webp", width: 1265, height: 712, alt: "Kinetiq V sample full-body routine listing exercises, sets, repetitions, and coach rationale.", caption: "Routine planning" },
      { src: "/projects/kinetiq-session.webp", width: 1265, height: 712, alt: "Kinetiq V session preparation dialog with Dynamic mode, intensity, and coaching choices.", caption: "Session preparation" },
    ],
    repositories: [
      { label: "GitHub · Product", url: "https://github.com/Riippex/kinetiq-v" },
      { label: "GitHub · Vision", url: "https://github.com/Riippex/kinetiq-v-vision" },
    ],
    website: {
      label: "Project site",
      url: "https://kinetiqv.rafaelpatinodiaz.com/",
      note: "Deployment may be offline.",
    },
  }],
  ["jobty", {
    cover: "/projects/jobty-dashboard.webp",
    coverAlt: "JobTY dashboard listing synthetic vacancies, fit scores, and review statuses for a demo candidate.",
    coverWidth: 1280,
    coverHeight: 720,
    gallery: [
      { src: "/projects/jobty-evaluation.webp", width: 1280, height: 720, alt: "JobTY sample vacancy evaluation showing matching reasons, concerns, and review actions.", caption: "Vacancy evaluation" },
      { src: "/projects/jobty-profile.webp", width: 1280, height: 720, alt: "JobTY profile editor displaying the professional summary and skills of a fictional candidate.", caption: "Candidate profile" },
    ],
    repositories: [{ label: "GitHub", url: "https://github.com/Riippex/JobTY" }],
  }],
]);

export function getProjectPresentation(slug: string): ProjectPresentation | undefined {
  return projects.get(slug);
}
