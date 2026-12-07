# Upgrading to Tora 0.3.0

Release 0.3.0 makes a clean automation-interface break. Native project schema `2.1.0`, saved projects, assets, revision history, variants, exports, and independent Rust artifact verification are preserved.

## Removed interfaces

The following MCP names no longer appear in discovery and return the standard unknown-tool error:

- `tora_compose`
- `tora_upload_asset`
- `tora_review_resolve`
- `tora_intake_read`
- `tora_intake_claim`
- `tora_intake_build`

Use `tora_upload_assets` with a one-item `items` array for single-asset upload. Use `tora_create` plus `tora_edit` for custom native projects, or `tora_starters` plus `tora_compose_starter` for the burger and racing starters.

Provider connection/model routes, browser intake lifecycle and asset routes, free-pack/from-chat composition, automatic translation, and legacy composition routes were removed without aliases. They return the normal unknown-route response.

The browser launcher accepts creation chat only as a saved handoff for an external MCP client; it runs no model and no background builds. The handoff creates an editable project plus a scoped review request that your client claims with `tora_review_claim` and fills with `tora_review_propose`. Translations are supplied by your external client through `tora_variants` or the variants HTTP endpoint.

## Review migration

Review now uses `tora-review-journal-2`. Notes require explicit native record scopes and per-note UUIDs. `tora_review_propose` accepts native `operations`, `proposalId`, `summary`, and `addressedNoteIds` covering every note; legacy field-value maps are not accepted. Tora verifies the actual diff and standalone-browser QA before offering a candidate. Acceptance remains explicit.

Old review journals are readable history only and cannot be resumed or promoted. In the browser, choose **Create new review from these notes**, select a new scope, and capture the current baseline.

## Existing local data

Tora does not delete or read obsolete credential files. If you no longer need them, manually remove these files from the project store (normally `.tora/native-projects/`):

- `.tora-connection.json`
- `.orcarouter.key`

Their contents are not printed, migrated, or included in diagnostics. Provider environment variables are no longer used; unset them in your own shell or process configuration when convenient.

Existing `.review-intakes` directories are left untouched. Original briefs, build metadata, and uploaded files remain there for manual recovery. Projects already created from an intake are ordinary native projects and do not need conversion.

Showcase demos now open preserved editable native fixtures rather than rerunning old authoring scripts. Existing materialized demos remain openable. Lean installations continue to hide showcases whose fixtures or assets are unavailable.
