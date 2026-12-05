# Compact native CLI adapter

`node scripts/lean/native/agent-cli.mjs` accepts one JSON request on stdin and prints one compact JSON response. `TORA_PROJECT_STORE` selects the store (default `.tora/native-projects`). The adapter shares `NativeAgentTools` with MCP; it makes no model calls.

Examples:

```json
{"command":"create","id":"my-game","name":"My game"}
{"command":"inspect","id":"my-game","tree":true}
{"command":"inspect","id":"my-game","includeReview":true}
{"command":"contracts","packs":["core"],"format":"compact"}
```

Edits require `id`, `expected`, `scope`, and either `operations` or `commitPreviewDigest`. `$project.base` covers project settings. `scopeCreates:true` permits only new records whose existing references are explicitly scoped. Out-of-scope changes return `PREVIEW` without mutation. Stale identities and digests fail closed.

Other commands:

- `history`: save, undo, or redo.
- `render`: write an edit-mode HTML preview.
- `qa`: run deterministic Creative QA.
- `export`: write standalone or network artifacts, a target batch, a variant matrix, or `format:"project"` for the editable bundle.
- `variants`: list, diff, upsert, delete, or create preset overlays, including externally supplied translations.
- `import`: validate and import an editable bundle.

Use the primary [authoring contract](TORA_CREATION_API.md) for operation, asset, review, QA, and export semantics. Engineering checks do not establish visual approval, physical-device behavior, official network acceptance, or campaign effectiveness.
