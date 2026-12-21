# Data handling policy

Persistence is deny-by-default. A feature may store data only after it names the
data owner, purpose, visibility, store, retention or expiry, deletion path, log
policy, and authorization boundary.

## Data classes

| Class | Portfolio examples | Allowed handling |
|---|---|---|
| Public evidence | Curated biography, project descriptions, source URLs, evidence versions | Persist durably and version it. Public claims may use only this class. Removal is a versioned change followed by cache or index invalidation. |
| Durable operational record | Consent and delivery status for a contact request, idempotency receipts, bounded policy decisions | Backend-owned persistence only when the behavior requires it. Store the minimum fields and define retention and deletion before release. |
| Session-transient input | Chat turns, pasted vacancies, model responses, retrieved chunks, SSE payloads | Process in memory for one request by default. If session continuity is introduced, use an ephemeral store with an explicit TTL and deletion path; do not place it in the durable database. |
| Short-lived control state | Rate-limit counters, Turnstile outcomes, deduplication keys, correlation IDs | Store only opaque or pseudonymous identifiers in a TTL-backed cache. Cache loss must not corrupt durable facts. |
| Sensitive ephemeral material | Raw resumes, uploads, contact text before delivery, provider request and response bodies | Validate, bound, and redact before use. Do not retain by default or include in logs, analytics, traces, events, or model memory. |
| Secrets and credentials | Cookies, access or refresh tokens, API keys, service credentials | Keep only in approved secret or secure session stores. Never place them in application persistence, Terraform state values, URLs, logs, prompts, browser storage, or public bundles. |

## Model control ledger

The shared model budget ledger is the one approved durable operational record for paid
model work (see [model control](runbooks/model-control.md)).

- Owner and store: the backend, in one shared Cloud Firestore database that no frontend code can
  reach; there is no public ledger API.
- Purpose: admit paid model calls under the approved daily, monthly and concurrency limits.
- Visibility: backend only.
- Content: opaque reservation ids, UTC period keys, integer micro-USD and token counts, policy,
  tariff and model versions, states and timestamps. Never an IP address or country, prompt,
  answer, contact data, CV text, tool payload or transcript.
- Retention: day and month counters expire 40 days after their accounting period ends, and a
  resolved reservation 40 days after its month ends (or after it was resolved, if later).
  Unresolved reservations (active or uncertain) have no expiry and are never deleted by TTL or
  cleanup until an explicit reconciliation resolves them. Firestore TTL deletion is
  asynchronous; logical expiry does not wait for it.
- Deletion: expiry and the backend's bounded cleanup. There is no per-visitor record to delete.
- Logs: outcome codes and counts only.
- The optional provider attaches the existing opaque reservation ID and fixed
  prompt version as billing-only labels, never visitor identifiers or content.
  These labels can be retained in the provider's billing system separately from
  the application's 40-day ledger retention. The owner reviews that external
  lifecycle before activation. The count receipt is weak-keyed process memory,
  consumed once, not a durable record or cross-session memory.

## Product defaults

- The explicitly enabled local Portfolio Studio can save one private CV file
  on the owner's workstation. It is authorized by the local preview and
  loopback origin, retained until replaced or deleted by the owner, and
  excluded from version control and deployment. The save route accepts no
  deployed traffic. See the [studio runbook](runbooks/portfolio-studio.md).

- Portfolio Studio production can save one private versioned draft owned by
  the signed-in portfolio owner. It contains the CV, reviewed Spanish text,
  unpublished project drafts and their embedded covers. The production Worker
  verifies Cloudflare Access on each request and writes at most 11 MB to one
  object in its private R2 bucket. No public URL, browser storage, model input,
  analytics or application logs receive draft contents. The object persists
  until replaced by the owner or deleted by the operator from R2. The local
  file and downloaded drafts remain under the owner's control.

- Optional owner-only Portfolio Studio MCP access (`/admin/mcp`) is disabled by
  default and reuses that same single R2 draft object with no additional
  database, session store, or OAuth token store. When explicitly enabled with a
  dedicated Cloudflare Access Managed OAuth audience, its stateless tools
  exclude private contact fields (`email`, `phone`) and inline cover image bytes
  from default responses, enforce a per-owner pseudonymous rate limit
  (`RATE_LIMIT_ADMIN_MCP`, 60-second window, HMAC key only), and log no
  payloads. Because MCP tool responses can enter the connected AI client's
  context, only trusted owner-authorized clients may be granted Access. See the
  [studio runbook](runbooks/portfolio-studio.md).
  The dev MCP uses a separate private Standard R2 bucket containing synthetic
  acceptance data only, with the same size, authorization and logging controls.
  The operator can remove its draft object after testing or replace it for
  subsequent tests. Production draft data must never be copied to dev.

- The optional Contact Email Routing Worker is a backend-authenticated provider
  adapter, not a mailbox. Contact fields and plain-text MIME bytes exist only for
  one bounded request/send; there is no durable message, queue or delivery receipt.
  It never reads Gmail. Sender/recipient and the distinct stage relay capability
  are provider secrets, never frontend configuration or Terraform payloads.
  Its approximate rate-limit binding holds only a fixed stage key and counts,
  logically bounded by its 60-second admission window; no IP, visitor identifier
  or contact content. Provider-managed physical retention is separate. Worker
  payload logging/observability is disabled. Account/provider and recipient mailbox
  retention still require operator review. See [Contact](runbooks/contact.md).

- Anonymous chat has no durable transcript or cross-session memory.
- Before external model processing is activated, disclose the provider, purpose,
  fields sent, global processing and applicable standard retention; obtain an
  explicit visitor choice and enforce its current notice version in the backend
  before token counting or inference. Contact consent and operator configuration
  do not substitute for this choice. The Assistant application service enforces
  this gate for async JSON and SSE; missing, malformed or stale choice uses the
  deterministic path without model processing. Choice and notice version live
  only in component/request memory, not browser storage, transcripts, logs or
  the ledger. See the [request contract](contracts/assistant-chat.md) and the
  remaining [activation checks](runbooks/vertex-provider.md#visitor-authorization-gate).
- Async assistant claim aliases, provider requests, output validation and token
  counts remain request-transient. Orphaned asynchronous work is observed without
  retaining a transcript or introducing new log fields. The approved model-control
  ledger remains the only durable model accounting record; provider activation
  and external retention require a separate review.
- Pasted job descriptions and job-match output are ephemeral and cannot add
  facts to the professional profile. With a separate, current visitor opt-in
  and human verification, Job Matching may send eligible excerpts to the same
  global Vertex provider and use the shared ledger. No portfolio evidence,
  visitor identity or Turnstile token is included in the model request. See the
  [job analysis contract](contracts/job-analysis.md).
- Agent memory is disabled until identity, consent, allowed values, retention,
  and deletion are implemented. If enabled, store only normalized allowlisted
  preferences explicitly requested by the user; never store secrets, free-form
  facts, permissions, or professional claims.
- Contact handling is not considered persistent by default. Before storing a
  submission, define consent, recipient, encryption, retention, deletion, and
  abuse controls. Prefer relaying the message and retaining only minimal
  delivery metadata when product requirements allow it.
- Retrieval indexes contain only approved public evidence plus source,
  visibility, and content-version metadata. Private repositories, raw resumes,
  local notes, and user session content are excluded.
- Shared events contain allowlisted identifiers and facts, never raw prompts,
  transcripts, vacancies, resumes, contact bodies, tokens, or provider payloads.

## Observability

Logs and traces may record correlation IDs, source IDs, model and prompt
versions, tool names, policy decisions, latency, status, and bounded reason
codes. They must not record raw user or model content, contact details, secrets,
hidden prompts, or chain-of-thought. Prefer counters and classifications over
payloads.

## Deletion

Ephemeral data expires automatically and supports explicit early deletion when
a session exists. Durable user data requires an owner-scoped deletion path.
When data also exists in object storage, an index, or a provider system, record
a tombstone and retry cleanup; do not report deletion complete until removal is
confirmed. Cleanup metadata may outlive the deleted record only as long as
required to finish and verify removal.

## Review gate

Any new database table, object, cache key, vector, event field, analytics event,
or log field must declare its data class and lifecycle. If the lifecycle is not
defined, keep the value in process memory and mark the persistence decision as
unresolved.
