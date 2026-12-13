# Tora Agent & MCP Setup

Connect Tora to your AI coding client over local MCP. The client supplies reasoning, model access, and credentials; Tora supplies deterministic authoring, asset optimization, Creative QA, and seven ad-network exporters. Tora does not accept or store provider keys.

## Install and connect

Use Node.js 22 or newer in your game workspace:

```bash
mkdir my-playable && cd my-playable
npx @tora-editor/tora init --client codex
npx @tora-editor/tora doctor
```

Other supported setup choices include `claude-code`, `cursor`, `opencode`, `gemini`, `all`, and `print`. Use `--dry-run` to preview configuration changes. Setup resolves the SHA-256-verified native binary, installs Playwright Chromium when needed, and preserves unrelated MCP configuration with a `.bak` backup. Cursor uses `.cursor/mcp.json`; OpenCode uses `opencode.json` in the workspace. `tora doctor` reports both configuration paths and whether each file is present.

For generic `mcpServers` configuration:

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

From a source checkout, run `npm install && npm run setup`, then use `node <path-to-tora>/bin/tora.mjs mcp --workspace <path-to-workspace>`.

The workspace anchors `.tora/native-projects`, `.tora/editor-state`, `.tora/remote-asset-cache`, `.tora/prepared-assets`, and workspace file uploads. Store and journal paths reject symlink traversal. `tora_brief` loads production and playable instructions from the installed package; `TORA_PLAYABLE_BRIEF` can select a different playable brief.

## Authoring workflow

1. Call `tora_brief` and save its digests for `alreadyRead` on later calls.
2. Call `tora_capabilities({summary:true})`, then request only required packs with `format:"compact"`.
3. Follow the [first-draft process](reference/CORE_AUTHORING.md#first-draft-even-for-a-one-line-concept) even when the prompt omits UI and sound. Author strictly inside Tora (`tora_create` → `tora_edit` → `tora_qa` → `tora_export`). Use `tora_compose_starter` for explicit examples. Never bypass Tora by hand-writing standalone HTML/JS/Canvas/WebGL runtimes. If a requested mechanic is unsupported, report the exact engine gap.
4. Prepare assets with `tora_list_assets`, `tora_fetch_cc0_pack`, `tora_stage_cc0_assets`, `tora_prep_assets`, and one or more `tora_upload_assets` items.
5. Inspect with `tora_inspect({id,tree:true})`, then edit with exact expected identity and scope. Review `PREVIEW` effects before committing `commitPreviewDigest`.
6. Run `tora_qa` and inspect individual full-size screenshots and actual playback. Export the editable bundle and required network artifacts with `tora_export`. Listen to the packaged mix and compare muted play.

The complete 20-tool contract and review protocol are in [`TORA_CREATION_API.md`](TORA_CREATION_API.md). The small stdin adapter is documented in [`NATIVE_AGENT_TOOLS.md`](NATIVE_AGENT_TOOLS.md).

## Browser launcher and review handoff

Run `npx @tora-editor/tora editor` and open `http://127.0.0.1:8001/?view=new`. The launcher opens/imports projects, creates any of six starters, and lists available showcase demos. Its creation chat saves the brief as a scoped MCP handoff for your external client; it makes no model call, stores no provider key, and runs no background model queue. Local project revisions and review candidates arrive through SSE live updates, with polling as a fallback; hosted static editing does not provide the local event stream.

Within a project, visual review notes require explicit native record scopes. Copy the handoff containing project and request IDs to your external client. The client claims and proposes through MCP; Tora verifies the candidate and the creator explicitly accepts or discards it. Translations arrive through the ordinary variants interface.

Lean npm installs omit showcase fixtures and large asset packs and hide unavailable demos. Source checkouts and the hosted showcase preserve all five demos. Hosted editing exposes only capabilities available in that static environment.

## Verification boundary

Automated checks establish engineering behavior only. Inspect real exported screenshots and footage, and keep human visual approval, physical-device testing, and official network acceptance as separate gates.

`network-rules/mintegral-appgrowth-single-html.json` is retained solely as a `rule-checker` fixture for `BlockedUnverifiedRules` and rejected-alias coverage. It is not an enabled Mintegral single-HTML exporter; the supported Mintegral target is the deterministic ZIP package.
