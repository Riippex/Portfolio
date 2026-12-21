# Portfolio Studio

`/admin` is the direct URL for the owner workspace. The CV tab is at
`/admin/cv`. Neither route has a link from the
public site and sends `Cache-Control: private, no-store` and
`X-Robots-Tag: noindex, nofollow`. The screen reads the published profile
and projects through the existing Portfolio API. The editor lets the owner add
projects, update names, descriptions and covers, and download a PDF CV from
editable fields. The public site continues to use the repository's approved
evidence. Publication is a separate workflow.

## Draft and CV files

- Owner and purpose: the portfolio owner uses the draft to prepare unpublished
  project content and CV details. Unsaved edits stay in the current page.
- In production, **Save private draft** writes the current CV, project drafts,
  reviewed translations and embedded covers as one private object. The next
  authenticated session opens that object. Each save replaces the previous
  version and checks its revision so a stale tab cannot overwrite a newer save.
  Download the local changes before refreshing if the Studio reports a conflict.
- Save and restore: **Download draft** saves a versioned JSON file with project
  covers and CV fields to a location chosen by the owner. **Open draft** loads
  it locally and replaces the current draft. The owner controls retention and
  deletion of downloaded files. Version 1 and 2 draft files still open. The
  editor converts older skills and languages into individual entries.
  Draft exports carry the reviewed Spanish translation map when one was loaded
  with the local CV or imported from a previous draft.
- **Save CV** is available in the loopback preview with a configured private
  file. The server validates a bounded request from the same origin and
  atomically replaces that file. It keeps one current CV until the owner
  replaces or deletes it. The preview loads it on the next visit. Keep the
  file under ignored `documents/` and control access through the workstation
  account. The save route is unavailable in deployed environments.
- Covers: JPEG, PNG and WebP up to 5 MB are converted locally to bounded JPEG
  images with a maximum 1,280-pixel side. Draft imports accept portfolio
  assets or embedded JPEGs. Public portfolio images are versioned separately.
  Saving a private draft does not publish its covers or projects.
- In the CV tab, the left column edits the English source. Drag a card onto
  a drop slot in its matching section in the live preview, or use the
  arrows, to change the entry order. The right column reflects saved
  entries and current field edits as they are made.
- Add technical skills individually, with an optional category. Add spoken
  languages with a level from A1 through C2 or Native. The chosen levels are
  used in the live preview and PDF. Older nonstandard proficiency descriptions
  are preserved as notes.
- Choose **English** or **Español** for the preview and export. The local
  preview can load a private Spanish translation map from the configured CV
  path plus `.es.json`. It is an array of English/Spanish text pairs and stays
  beside the ignored CV file. New or modified prose uses the browser's
  on-device Translator API where supported. No remote fallback is used.
  Untranslated edits stay visible and block Spanish export until translated.
  Translations generated on demand can be saved with the private or downloaded
  draft when they fit its translation limits.
- **Preview PDF** opens the actual paginated document. **Download PDF** in
  that dialog saves the same bytes. The filename comes from the display name.
  The template supports Latin-script text including accented names.
- Authorization and logs: the same owner authentication gates the editor and
  the production draft endpoint. **Save CV** writes to the loopback server.
  **Save private draft** writes to the private bucket. PDF rendering, draft
  exports and cover conversion run in the browser. The app logs no edited
  content. PDFs use the approved profile links when available.

## Local review

With the backend running in the local stage, start Next.js on loopback:

```powershell
$env:PORTFOLIO_STAGE = "local"
$env:PORTFOLIO_ADMIN_LOCAL_PREVIEW = "true"
$env:PORTFOLIO_ADMIN_LOCAL_CV_PATH = (Resolve-Path "../documents/studio-preview").Path + "/cv-template.json"
$env:PORTFOLIO_BACKEND_URL = "http://127.0.0.1:5233"
npm run dev -- --hostname 127.0.0.1 --port 3012
```

Open `http://127.0.0.1:3012/admin`. Use preview mode on a workstation listener
only. It requires both the explicit local stage and Next.js development mode.
Production builds cannot use that setting to open the page.

Create the ignored `documents/studio-preview` directory before setting the CV
path. Leave the CV path unset for a preview that uses downloadable drafts only.

## Deployed access

Configure a Cloudflare Access self-hosted application for the exact portfolio
host and both `/admin` and `/admin/*`, with Google sign-in, a single exact
owner identity and an application session of at most one hour.
Use a separate audience for each deployed environment and keep the
existing private dev admission in place.

Configure the following server-side Worker settings. Use the actor subject
from the owner's verified Access identity, never a subject from visitor
input. Do not put these settings in `NEXT_PUBLIC_*` variables.

| Setting | Value |
|---|---|
| `PORTFOLIO_ADMIN_ACCESS_ISSUER` | The exact team origin, `https://<team>.cloudflareaccess.com` |
| `PORTFOLIO_ADMIN_ACCESS_AUDIENCE` | The application's 64-character AUD tag |
| `PORTFOLIO_ADMIN_ACCESS_SUBJECT` | The owner's Cloudflare Access user ID |

The server validates the Access JWT signature against the team's rotating
public keys, and checks its issuer, audience, subject, timestamps and token
type before loading the screen. It denies access when a required setting or
valid token is missing. Token contents and owner identity are not emitted in the
page, forwarded to the public Portfolio API or saved by the application.
The public keys are held briefly in memory.

Verify the owner sign-in, anonymous denial, a different account denial, and
private response headers on the deployed host before relying on the route.

### Private draft storage

Provision the Standard `rafael-portfolio-studio-prod` R2 bucket before deploying
the frontend with the `STUDIO_DRAFTS` binding. Keep public `r2.dev` access and
custom domains disabled. Each Wrangler environment binds its own private
Studio bucket. Provision `rafael-portfolio-studio-dev` as a separate Standard
bucket for synthetic MCP acceptance data. The browser draft endpoint remains
production-only. No user-specific values are committed.

`GET /admin/draft` returns the current draft and its `ETag`, or `204` when it
does not exist. `PUT /admin/draft` requires the same origin, JSON, and either
`If-Match` for the existing revision or `If-None-Match: *` to create it. A stale
revision returns `412`. Both methods verify the signed owner identity and send
`Cache-Control: private, no-store`. Requests are capped at 11 MB. The object key
is `studio/current.json`; the operator can delete it in R2 when the owner asks.
Keep any exported backup private. To roll back the web feature, deploy the
previous Worker version and leave the bucket private for recovery.

Any future server operation on drafts, uploads, publication or CV artifacts
must independently authorize the owner. Protect browser mutations against
CSRF and review the lifecycle of new stored content.

### Agent MCP access (`/admin/mcp`)

`/admin/mcp` exposes a stateless Streamable HTTP Model Context Protocol (MCP)
handler on the frontend Worker so authorized AI clients can read and update the
owner's private Studio draft without opening the browser editor.

- **Disabled by default:** `/admin/mcp` returns `404` unless the server-side
  Worker setting `PORTFOLIO_ADMIN_MCP_ENABLED` is explicitly set to `"true"`.
- **Dedicated Cloudflare Access application (Managed OAuth):** configure a
  separate Cloudflare Access application for the exact `/admin/mcp` path with
  Managed OAuth, Google sign-in, the single exact owner identity, short
  token/grant lifetimes (at most one hour), and allowed client redirects for
  approved MCP clients only.
- **Audience isolation:** set `PORTFOLIO_ADMIN_MCP_ACCESS_AUDIENCE` to the MCP
  application's 64-character AUD tag. It must differ from
  `PORTFOLIO_ADMIN_ACCESS_AUDIENCE`. The Worker rejects tokens minted for the
  web Studio audience as well as shared-audience configurations, and validates
  `RS256` signature, `iss`, `aud`, `sub`, `type = "app"`, `email`, `iat`, `nbf`,
  and `exp` before executing any tool.
- **Rate limit and request bounds:** `/admin/mcp` enforces the dedicated
  `RATE_LIMIT_ADMIN_MCP` binding (30 requests per 60 seconds per authorized
  owner, keyed by an HMAC pseudonym of the owner subject), caps request bodies
  at 256 KiB, rejects JSON-RPC batch arrays before tool dispatch (`400`),
  rejects non-`POST` methods with `405` (`Allow: POST`) and cross-origin browser
  requests with `403`, sends `Cache-Control: private, no-store`,
  `X-Robots-Tag: noindex, nofollow`, and logs no draft payloads.
- **Shared R2 draft and concurrency:** tools reuse `studio/current.json` in
  `STUDIO_DRAFTS`, `parseDraft`, the 11 MB draft cap, and conditional ETag
  writes (`If-Match` / `If-None-Match`). Every mutation requires the exact
  `revision` ETag from a prior read (`null` only when creating the initial
  draft) and returns a `REVISION_CONFLICT` tool error if another MCP call or a
  browser Studio save updated the object first.
- **Bounded tool surface and privacy:** initial tools are `list_projects`,
  `get_cv_section`, `update_cv_fields`, `upsert_cv_entry`, `update_cv_skills`,
  `update_cv_languages`, and `upsert_project`. Default tool results exclude
  inline JPEG cover bytes and private contact fields (`email`, `phone`).
  Editing one section preserves untouched sections, embedded cover images,
  private contact fields, and reviewed English/Spanish translations. No paid
  model calls run inside the Worker. Public portfolio evidence remains unchanged
  until a separate owner-approved publication commit under ADR 0002.
- **Client data-flow notice:** tool results returned by `/admin/mcp` can enter
  the connected AI client's model context. Authorize only trusted MCP clients
  owned or approved by the portfolio owner.

- [Cloudflare application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
- [Cloudflare application tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)
- [Cloudflare JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
- [Cloudflare Access Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/)
