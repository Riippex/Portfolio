# Job analysis

`POST /api/jobs/analyze` proxies to `POST /v1/jobs/analyze`. The existing
`vacancyText` field accepts 10 to 5,000 characters after trimming. Requests keep
the signed visitor identity and shared assistant/job rate limits.

Rules-based analysis is the default. To request Google-assisted requirement
selection for one submission, send an optional `modelConsent` object with
exactly `accepted: true` and `noticeVersion: "job-google-global-standard-v1"`,
plus a fresh `turnstileToken` where human verification is configured. A missing,
malformed or stale choice uses the original rules-based path without provider
access. A failed human check for a valid opt-in returns `403`.

Google Cloud Vertex AI receives up to 30 eligible lines of 10 to 200 characters
from the current vacancy, instructions and a response schema. Generation also
carries opaque accounting labels. Processing is global under Google's standard
retention policies. The model selects up to ten supplied excerpt numbers, up to
the response limit of ten total requirements. It supplies no replacement
text, scores, claims or citations. The backend preserves requirements it already
recognizes in lists, uses whole excerpts and checks the selected requirements
against the same versioned evidence and qualifier rules as the default path.

The existing response fields are unchanged. For an opted-in request,
`analysisMode` reports `google-assisted` when selected excerpts contributed to
the result, or `rules` when the server used the original analysis. Disabled or
unavailable service, ineligible input, denied budget and invalid model output
all return the rules result. The server attempts at most one generation.

The vacancy, extracted text, model output and visitor choice exist only for the
request. The shared model-control ledger stores only operational accounting.
See [data handling](../data-handling.md) and the
[Vertex runbook](../runbooks/vertex-provider.md) for activation.
