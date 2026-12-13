# Tora native authoring contract

Tora 0.4 is a local, MCP-first authoring framework. External AI clients own reasoning, models, credentials, and execution. Tora provides deterministic native transactions, asset preparation, starters, scoped review candidates, QA, exports, and revision history. No Tora workflow calls a model provider.

Start the local editor with `npx @tora-editor/tora editor`, or `npm run dev:editor` from a source checkout. The default is `http://127.0.0.1:8001/?view=new`; projects live in `.tora/native-projects`. `EDITOR_PORT`, `EDITOR_STORE`, and `EDITOR_PROJECT` override source-checkout defaults.

## Native projects and transactions

Projects remain Creative Project `2.1.0` documents. Scenes, components, variables, gameplay behaviors, events, event bindings, assets, variants, and revision identities use the existing serialized format. Do not rewrite stored projects when changing authoring clients.

Every edit is a `tora-transaction-1` envelope:

```json
{
  "format": "tora-transaction-1",
  "expected": {"revisionId": "initial", "contentHash": "sha256:..."},
  "operations": [
    {"kind": "createComponent", "component": {
      "id": "cta", "contract": "native.button.v1", "sceneId": "scene.play",
      "transform": [1, 0, 0, 1, 80, 250], "parameters": {"width": 180, "height": 80}
    }}
  ]
}
```

Preview first, inspect actual changed records and dependency cascades, then commit the exact `previewDigest`. `scope` lists every intended changed record. `$project.base` authorizes project settings such as the Store URL and start scene. With `scopeCreates:true`, new records are allowed only when all their pre-existing component, behavior, event, binding, and variable references are also in scope. New assets and project settings are never implicitly authorized.

Operations cover scene creation/rename/deletion, component creation/rename/duplication/deletion, parameters, transforms, prototypes, ordering, reparenting, grouping, variables, behaviors, events, bindings, registered assets, asset replacement, start scene, and Store URL. Discover the exact operation and property vocabulary with `tora_capabilities`; do not rely on prose as the schema.

Preview and commit use the same `NativeService`, validator, asset lowering, compiler, commit lock, and atomic history guards over MCP, HTTP, and the small CLI. A stale revision or digest fails without rebasing. Each commit is one undoable revision and does not itself grant creative approval.

## MCP authoring

Call `tora_brief` before authoring, then use `tora_capabilities({summary:true})` and scoped compact capability discovery. The 0.4 surface contains 20 tools:

- Discovery: `tora_brief`, `tora_capabilities`, `tora_inspect`, `tora_starters`.
- Projects: `tora_create`, `tora_compose_starter`, `tora_edit`, `tora_history`.
- Assets: `tora_list_assets`, `tora_fetch_cc0_pack`, `tora_stage_cc0_assets`, `tora_prep_assets`, `tora_upload_assets`.
- Delivery: `tora_render`, `tora_qa`, `tora_export`, `tora_variants`.
- External review: `tora_review_claim`, `tora_review_propose`, `tora_review_needs_scope`.

For both MCP and HTTP, apply the [first-draft process](reference/CORE_AUTHORING.md#first-draft-even-for-a-one-line-concept). Use `tora_create` or `POST /api/projects` for a new theme. Compare two playable outcomes, check the HUD at phone size and listen to the packaged mix before expanding production.

The six editable examples are `stack-and-serve`, `tap-targets`, `tap-targets-3d`, `drag-sort`, `match-three` and `lane-rush-3d`. `tora_starters` and `GET /api/starters` list the UI and source IDs under `roles`. Explicit example creation without asset overrides keeps its samples. With `art` or `audio` overrides, provide every listed art and sound role. Partial overrides return `E_STARTER_INHERITED_ROLES` before creating anything, with omitted roles and sources. Use `includeLegacyDemos:true` only when intentionally retaining those samples. Both composition routes report inherited UI and media. The example's objective and presentation still need creative review. MCP `deliver:true` writes an example draft, editable bundle and QA evidence.

`tora_list_assets` and `GET /api/assets/catalog` omit known demos by default, including cached matches. Direct source IDs still resolve. Use `includeLegacyDemos:true` (HTTP query `includeLegacyDemos=true`) for deliberate sample discovery. The same flag controls fallback suggestions after failed CC0 downloads. An empty result calls for original work, studio uploads or fresh verified sourcing. Follow the [provider guide](reference/CC0_PROVIDERS.md) for supported remote sources. `kind:"font"` discovers local WOFF2 fonts. The existing staging routes retain their OFL notices, source URLs and hashes. Bind the `font` slot, check script coverage and test fallback in the package.

`tora_upload_assets` handles one or up to 32 assets; use a one-item batch for a single file. Prefer workspace `filePath` values to avoid MCP frame limits. PNG/JPEG/WebP/WAV/MP3 uploads accept up to 8 MB; workspace GLB/glTF/OBJ inputs accept up to 32 MiB. WOFF2 font uploads accept up to 2 MB and delivered fonts are bounded to 256 KB. Other delivery assets are bounded to 700,000 bytes and original masters and license evidence are retained. `preferWebp:true` opts in to WebP image candidates; static `image/webp` and `font/woff2` assets use the same validated asset-slot workflow. `tora_qa` and `tora_export` also accept `preferWebp`, and `fitTargetBudget:true` can select WebP while fitting a tight network budget. Use `tora_prep_assets` for mechanical image work and dependency-aware 3D preparation.

`tora_inspect({id,tree:true})` returns a compact scene outline. `includeReview:true` adds compact pending review summaries. `tora_variants` manages locale and creative overlays. External clients supply translations through `upsert`; there is no automatic translation operation.

The server advertises MCP prompts and resources alongside tools. `prompts/list` and `prompts/get` expose `create-playable`, `review-and-repair`, and `localize-and-export-matrix`. `resources/list` exposes `tora://projects`; `resources/templates/list` exposes `tora://projects/{id}/tree`, `tora://projects/{id}/review`, and `tora://projects/{id}/qa/latest`. Read them with `resources/read`. Project IDs in prompt arguments and resource URIs must match `^[a-z][a-z0-9-]{1,47}$`; malformed or unrecognized URIs fail closed. Resource payloads are JSON.

## HTTP boundary

Mutations require the exact local Origin and Host, `Content-Type: application/json`, and the documented body limits. Project IDs use 2–48 lowercase letters, digits, and hyphens and start with a letter. Record IDs permit lowercase letters, digits, underscores, dots, and hyphens, start with a letter, and are at most 96 characters.

| Endpoint | Behavior |
|---|---|
| `GET /api/creation/capabilities` | Canonical contracts, operations, limits, and network targets |
| `GET/POST /api/projects` | List or create empty native projects |
| `POST /api/projects/import` | Import an editable `.tora.json` bundle |
| `GET /api/starters`, `POST /api/starters/compose` | Discover or instantiate the six starters |
| `GET /api/demos`, `POST /api/demos/open` | List available showcases or import their preserved native fixture |
| `GET /api/projects/:id` | Read the working or requested immutable revision; `tree=1` returns an outline |
| `POST /api/projects/:id/transactions/preview` | Validate operations and return effects and digest |
| `POST /api/projects/:id/transactions` | Commit the exact preview atomically |
| `POST /api/projects/:id/history` | Save, undo, or redo against the expected identity |
| `POST /api/projects/:id/accept` | Explicitly approve a revision |
| `POST /api/projects/:id/assets` | Upload one asset or `{assets:[...]}` in one revision |
| `GET /api/assets/catalog`, `POST /api/assets/fetch-cc0`, `POST /api/assets/prep` | Discover, fetch, and prepare verified assets |
| `POST /api/projects/:id/stage-cc0` | Stage verified CC0 assets or bundled OFL fonts atomically |
| `GET/POST /api/projects/:id/variants` | List, materialize, upsert, delete, or preset variants |
| `POST /api/projects/:id/export` | Export standalone or one of seven network profiles |
| `POST /api/projects/:id/export-matrix` | Start a pinned target/variant matrix; poll its job URL |
| `POST /api/projects/:id/qa` | Run Creative QA on a revision |
| `GET /api/projects/:id/render` | Lower assets and return preview identity |
| `GET/POST /api/projects/:id/review` | Create/read scoped requests and candidates, promote, or discard |
| `GET /api/projects/:id/events` | Localhost-only SSE stream of `project-updated` revision and candidate snapshots; at most 16 concurrent streams |

The SSE endpoint watches project revisions and the shared review journal, debounces bursts for 150 ms, and sends a `: ping` comment every 25 seconds. Event data contains `revisionId`, `contentHash`, `pendingReviewCount`, and `latestCandidateId`. Disconnecting immediately closes its watchers and timers. Local Studio uses `EventSource` for immediate refreshes and candidate inspection, with 5-second polling as a fallback; the hosted static sandbox does not connect. Creation handoffs and active review requests provide **Copy MCP prompt** buttons.

Removed provider, intake, free-pack/chat composition, automatic translation, and legacy composition routes return the normal unknown-route response. Store changes use ordinary native transactions.

## Scoped external review

A new request uses journal format `tora-review-journal-2` and contains a request UUID, exact baseline, and one to eight notes. Each note has its own UUID, text, optional captured JPEG frame and scene/moment context, explicit record scopes, and `allowCreates`. General notes must choose a scope. `$project.base` explicitly authorizes project settings.

The external client calls `tora_review_claim`, inspects the baseline, then calls `tora_review_propose` with native `operations`, a proposal UUID, summary, and every note UUID in `addressedNoteIds`. It does not submit a scope; effective authorization comes only from the stored request. Use `tora_review_needs_scope` when broader authorization is required.

Tora previews the operations, enforces scope against the actual diff including cascades and deletions, builds an isolated candidate, and runs standalone-browser QA. The working revision does not move. Proposals may reference registered project assets but cannot ingest asset bytes. Failed QA remains diagnostic and cannot be promoted. Duplicate proposal UUIDs are idempotent only for identical payloads.

The browser presents baseline/candidate previews and accept/discard controls. Acceptance rechecks baseline and digest and commits one undoable revision. Stale or failed candidates cannot be promoted. Previous review journals remain read-only history; create a fresh scoped request to reuse their notes.

## QA, exports, and saved content

Creative QA checks static audio/text rules and exercises 320×568, 390×844, 768×1024, and 844×390 layouts and primary input. Review candidates use standalone-browser QA; network acceptance remains an export concern. `tora_qa` saves screenshots, contact sheets, and optional motion filmstrips/WebM footage under `outputDir` and returns only the JSON report by default. Pass `includeImages:true` to opt in to appending labeled inline MCP `image` blocks for `screenshots/contact-sheet.png`, `screenshots/filmstrip-interaction.png`, and `screenshots/filmstrip-end-card.png` when present (capped at 1,500,000 base64 bytes total). Inspect real full-size screenshots and playback, not only contact sheets.

The seven network targets are Unity Ads, AppLovin, Meta, Google Ads, ironSource/LevelPlay, Mintegral, and TikTok. Network exports run Creative QA and independent Rust artifact inspection on the exact delivered bytes. Google, Mintegral, and TikTok use deterministic ZIPs. `fitTargetBudget:true` re-optimizes from retained masters without changing the stored revision. `confirmReviewed` is forwarded only when explicitly supplied.

Showcase demos import preserved editable native fixtures from `source/showcase`; large fixtures and asset packs are excluded from the lean package and unavailable demos stay hidden. Existing saved projects, legacy gameplay behaviors, specialized QA playthroughs, and supported variant overlays remain intact. The Rust verifier remains an independent offline check even where JS has equivalent validation. `network-rules/mintegral-appgrowth-single-html.json` is retained solely as a `rule-checker` unverified-rules test fixture.

Engineering verification, AI visual inspection, human approval, physical-device testing, and official ad-network acceptance are separate statuses.
