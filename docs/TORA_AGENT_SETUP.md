# Tora Agent & MCP Setup

Connect Tora once via local MCP, then describe the playable ad you want using your existing AI coding client (**Perch**, **Claude Code**, **Cursor**, **OpenAI Codex**, or **Gemini CLI**) without buying a separate Tora API key. The integration supplies Tora's production briefs, deterministic authoring tools, non-destructive asset optimization, 4-viewport Creative QA, and seven free ad-network exporters.

## 1. Zero-Rust CLI Setup (or Local Source Setup)

### Packaged CLI (`@tora-editor/tora`, no Rust required)

From your game workspace (Node `>= 22` only):

```bash
npx @tora-editor/tora init --client cursor   # or perch | claude-code | codex | gemini | all | print
npx @tora-editor/tora doctor                 # verify Node, prebuilt native binary, Chromium & workspace
```

`tora init` resolves or downloads the SHA-256-verified prebuilt `playable` binary, ensures Playwright Chromium is installed, and merges Tora into your client's tool configuration. Use `--dry-run` to preview edits without modifying files.

### From a Source Checkout

From the Tora repository root, install dependencies and build the local Rust binary + editor bundle (pass `--prebuilt` to skip Rust):

```bash
npm install
npm run setup
```

`npm run setup` checks Node (>= 22) and Rust (unless `--prebuilt`), builds `playable` (plus legacy decoders), ensures Playwright Chromium is available for Creative QA, builds the local editor UI, verifies trusted runtime & mock-host bundles, and prints a ready-to-paste MCP configuration.

## 2. Connect Tora to Your AI Coding Client

Use `tora init --client <client>` above, or add the single `tora mcp` command manually:

### Perch

Run this once in the folder you want Perch to use for your playable.

```bash
npx @tora-editor/tora init --client perch
```

Setup verifies the Tora brief and capabilities and adds the tool connection to `.perch/mcp.json`. Reopen Perch in that folder and describe the playable you want. Choose your model in the Perch composer. Perch may ask you to approve local workspace writes, depending on its permission mode. Perch launches the installed package directly through Node. If you remove that installation or clear the npm execution cache, rerun setup in the same folder.

### Generic MCP (`mcpServers` — Cursor, Claude Desktop, Windsurf, Gemini CLI)

```json
{
  "mcpServers": {
    "tora": {
      "command": "npx",
      "args": ["-y", "@tora-editor/tora", "mcp", "--workspace", "<path-to-workspace>"]
    }
  }
}
```

From a source checkout, use `"command": "node"` with `"args": ["<path-to-tora>/bin/tora.mjs", "mcp", "--workspace", "<path-to-workspace>"]`.

- **Cursor:** Add to `.cursor/mcp.json` in your workspace or `~/.cursor/mcp.json` globally.
- **Gemini CLI:** Add the `mcpServers` block to `~/.gemini/settings.json`.

### Claude Code

```bash
claude mcp add tora -- npx -y @tora-editor/tora mcp --workspace "<path-to-workspace>"
```

### OpenAI Codex

```bash
codex mcp add tora -- npx -y @tora-editor/tora mcp --workspace "<path-to-workspace>"
```

Optionally install the repository skill in Codex by copying or symlinking `skills/tora-playables` into `~/.codex/skills/`. Reopen your agent session after updating MCP settings.

### Brief & Project Store Resolution

- **Single active workspace:** Pass `--workspace <dir>` (or `TORA_WORKSPACE_ROOT`) to anchor `.tora/native-projects`, `.tora/editor-state`, `.tora/remote-asset-cache`, `.tora/prepared-assets`, and `filePath` uploads strictly inside that workspace. Both the project store and revision journal enforce symlink checks (`E_WORKSPACE_SYMLINK` / `E_NATIVE_STORE_SYMLINK`) and disallow paths outside `<workspace>/.tora/` or `<workspace>/reports/`.
- **Portable briefs:** `tora_brief` loads `PRODUCTION_MASTER.md`, the playable creative brief, UI/win-effect references, and authoring docs directly from the installed package. By default it uses `TORA_PLAYABLE_BRIEF` if set, otherwise `~/.codex/PLAYABLE_AI_MASTER.md` if present, and otherwise the bundled [`docs/PLAYABLE_BRIEF.md`](PLAYABLE_BRIEF.md).
- **Fail-closed protocol:** The adapter implements MCP `2025-11-25` over stdio and rejects mutations until `tora_brief` has succeeded in that session.

Run `npm run test:mcp` to verify brief loading, revision-safe edits, media uploads, previews, and exports.

## 3. MCP Tool Reference

The connected client discovers exact argument schemas via MCP `tools/list`.

| Tool | Purpose |
|---|---|
| `tora_brief` | Load production instructions, playable brief, win/CTA guidance, and API docs. Pass `alreadyRead: [{ name, sha256 }]` from `digests` on re-reads to omit unchanged docs |
| `tora_capabilities` | Discover supported 2D/3D visual, behavior, event, action, and concept contracts (`summary: true` index, `packs` + `format: "compact"` for compact unit-bearing schemas) |
| `tora_create` | Create an empty editable native project |
| `tora_starters` / `tora_compose_starter` | Discover starters and build an editable draft. Set `deliver: true` to save HTML, project bundle and QA evidence together. |
| `tora_compose` | Compile a structured creative concept and prepared assets into an editable playable |
| `tora_inspect` | Read project state, compact scene outline (`tree: true`, optional `sceneId`), records, dependencies, and revision identity |
| `tora_edit` | Preview and atomically commit scoped operations against the expected revision (`scopeCreates: true` for reference-safe new records; `commitPreviewDigest` to commit cached previews without re-sending `operations`) |
| `tora_list_assets` | Search verified local & cached remote CC0 sprites, audio, and meshes with dimensions, 3D facts, and style families (`includeRemote: true` searches allowlisted Kenney, Quaternius, and CC0-filtered OpenGameArt packs) |
| `tora_fetch_cc0_pack` | Download from an allowed origin, verify CC0, and cache optimized 2D/audio up to 8,000,000 bytes or GLB/glTF/OBJ up to 32,000,000 bytes in `.tora/remote-asset-cache`. Supports `fileFilters`, `kind`, texture/triangle/byte targets, `pivotMode:"origin"\|"center"\|"bottom-center"`, and per-model skip diagnostics. External-only Quaternius downloads return manual workspace-import guidance |
| `tora_stage_cc0_assets` | Atomically stage up to 32 verified local/cached CC0 assets with provenance, retained 3D masters, optional per-item texture/triangle overrides, and single visual style family enforcement |
| `tora_prep_assets` | Prepare PNG/JPEG mechanically (`crop`, `trim`, `resize`/`maxSide`, `sliceGrid`) or directory-based OBJ/glTF/GLB through `prep-3d` into `.tora/prepared-assets` with hash-bound provenance, dependency manifests, and lossless 3D masters. Use the returned `subNodes` for named parts and `animations` to select `animate-3d` clips |
| `tora_upload_asset` | Upload raw PNG/JPEG/WAV/MP3 up to 8 MB or workspace GLB/glTF/OBJ up to 32 MiB with rights metadata and automatic non-destructive optimization. Supports `useOriginal`, `sourceHash`, prepared provenance, texture/triangle overrides, and `pivotMode:"origin"\|"center"\|"bottom-center"` via prep |
| `tora_upload_assets` | Batch upload and optimize up to 32 assets in one atomic revision (prefer workspace `filePath` to avoid the 12 MiB MCP frame limit; preserves prepared provenance, dependency lineage, and `styleFamily`) |
| `tora_render` | Write an editable HTML scene preview artifact for visual inspection |
| `tora_qa` | Run static, acoustic, 4-viewport layout, primary-interaction, and post-SLA motion filmstrip QA (`screenshots/filmstrip-interaction.png` + real-play `filmstrip-end-card.png`; opt-in `recordVideo: true` writes `screenshots/gameplay.webm`; `fitTargetBudget:true` verifies a fitted export variant) |
| `tora_export` | Write standalone HTML, any of seven ad-network HTML/ZIP artifacts, a multi-network batch (`targets: [...]`, `outputDir`), a pinned variant matrix (`variants: [...]`), or a `.tora.json` project bundle. Google/Mintegral/TikTok write deterministic ZIPs. `fitTargetBudget:true` deterministically re-optimizes referenced media from retained masters without mutating the stored revision. `variantId` selects one overlay; `confirmReviewed` is forwarded only when explicitly supplied |
| `tora_variants` | List, materialize/diff, upsert, delete, or create preset sidecar variants with optimistic cross-process locking. Locale overlays require complete visible string coverage |
| `tora_history` | Save, undo, or redo project revisions |
| `tora_review_*` / `tora_intake_*` | Claim and resolve visual review notes or studio intake briefs from the local editor |

### Fast Token-Saving Workflow

1. **Discover cheaply:** `tora_brief({})` once (save `digests` for `alreadyRead` on re-reads), `tora_capabilities({ summary: true })`, then `tora_capabilities({ packs: [...], format: "compact" })`.
2. **Source, prep & batch assets:** Use `tora_list_assets` / `tora_fetch_cc0_pack` + `tora_stage_cc0_assets` for verified CC0 2D/3D/audio packs (single visual style family enforced), or run `tora_prep_assets` (`trim` / `crop` / `resize` / `sliceGrid`, or `prep-3d` for model bundles) followed by `tora_upload_assets` (automatically preserving hash-bound provenance, dependency lineage, and `styleFamily`).
3. **Inspect & edit leanly:** Use `tora_inspect({ id, tree: true })` before targeted `ids` reads; use `tora_edit` with `scopeCreates: true` (existing targets still require explicit `scope`) and `commitPreviewDigest` when committing a reviewed `PREVIEW`.
4. **Triage motion & layout, then inspect full-size:** Use `screenshots/contact-sheet.png` and `screenshots/filmstrip-interaction.png` (plus opt-in `recordVideo: true` → `screenshots/gameplay.webm`) to inspect layout, animation, and particle payoff mid-build, then inspect the individual full-size viewport PNGs and real playback before final delivery.
5. **Batch export:** `tora_export({ id, targets: [...], outputDir })` compiles targets in parallel, reuses verified QA receipts where unchanged (note: cached passes are shared across MCP/HTTP/intake keyed by artifact, checker, and Playwright/Chromium version, so a borderline 150 ms timing pass remains cached until the artifact, checker, browser version, or stored screenshots change), lowers shared assets once and runs full Creative QA plus Rust artifact checks with bounded parallel contexts and private staging before writing files. Verified evidence is published under content-addressed `qa/by-artifact/...` directories, and outputs are written atomically in per-target/per-variant folders.

### Recommended First Prompt

> Create a 20-second cozy farm match playable in Tora using verified CC0 assets, responsive portrait and landscape layouts, rewarding feedback, and a clean Store CTA end card. Run Creative QA, inspect screenshots, and export both the editable bundle and Unity/AppLovin HTML.

For the complete sorting genre slice, use `tora_compose` with mechanic `sort-puzzle`, goal `3`, and the `sort` asset/cue plan documented in [Core authoring](reference/CORE_AUTHORING.md). The local `author-sort-puzzle.mjs` builder supplies the verified Crop Sort concept. In the editor's free-assets flow, select the **Crop Sort Art Pack** (`crop-sort`) or call `/api/projects/from-chat` with that `packId`; this creates real carrot/corn/tomato drag-and-crate gameplay with Casual Warm audio, win, timeout, and Store CTA states. The module also supplies overlay-compatible shorter-hook, easier-win, and high-contrast-CTA presets.

## 4. Local Editor UI & HTTP Fallback

Start the local visual studio & review editor anytime:

```bash
npm run dev:editor
```

Open `http://127.0.0.1:8001/?view=new` (configurable via `EDITOR_PORT`) to:
- Inspect and play all four showcase demos (*Tiny Harvest*, *Traffic Tycoon*, *Mini Golf 3D*, *Sky Blaster 3D*) when running from a source checkout. Lean npm installations omit demo packs and hide unavailable demo actions.
- Drop in assets and create `$0` MCP handoff briefs, or optionally connect a verified BYOK API key (Google Gemini, OpenAI, or Anthropic Claude) for in-browser builds and visual revision notes. With **Free assets only**, the Crop Sort pack also supports immediate `$0` composition without a model call.
- Export standalone drafts plus Unity Ads, AppLovin, Meta, Google Ads, ironSource / LevelPlay, Mintegral, and TikTok builds.

For direct HTTP automation, see [`docs/TORA_CREATION_API.md`](TORA_CREATION_API.md) and [`docs/NATIVE_AGENT_TOOLS.md`](NATIVE_AGENT_TOOLS.md).

## 5. Verification Boundaries

Automated checks and `tora_qa` establish engineering quality only. Always open and inspect real exported screenshots and gameplay footage before shipping, and treat human visual sign-off, physical-device testing, and every ad network's official preview/acceptance as separate gates.
