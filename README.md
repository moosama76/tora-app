# Tora — Local MCP-First Playable Ad Framework
[![M8ven Score](https://m8ven.ai/badge/mcp/moosama76-tora-engine-cd3fcm?v=86d74ba3d885cd01144d1e74220cd1d2)](https://m8ven.ai/mcp/moosama76-tora-engine-cd3fcm?s=readme)

**Build editable, responsive 2D & 3D HTML5 playable ads directly from Claude Code, Cursor, OpenAI Codex, Gemini CLI, or OpenCode.**

- **Fast Local Setup:** Install with `npx` using Node.js `>= 22`. Native binaries and headless Chromium set up automatically.
- **Works With Your Existing AI Agent:** Connects locally over MCP — no cloud credit burn, no vendor lock-in, and your assets never leave your machine.
- **Flexible Assets & Auto-Optimization** · Use studio uploads, custom or generated assets, and verified third-party/CC0 libraries. Drop PNG/JPEG/WAV/MP3 files up to 8 MB or GLB/glTF/OBJ models up to 32 MiB, with delivery assets optimized to `<= 700 KB`, opt-in WebP support, embedded WOFF2 brand fonts, and masters retained. The [provider guide](docs/reference/CC0_PROVIDERS.md) covers verified downloads from Kenney, Quaternius, OpenGameArt, KayKit, Poly Haven and Meta Open Sound (CC0 piano and guitar collections only). Quaternius packs hosted on external drives require manual workspace import.
- **Editable 2D & 3D Scene Graph:** Revision-checked, undoable scene documents instead of fragile throwaway HTML rewrites.
- **Built-In Creative QA:** Automated 4-viewport mobile layout, audio unlock/level checks, 8-frame interaction motion filmstrips, and optional WebM capture.
- **7 Free Ad-Network Exporters:** Unity Ads, AppLovin, Meta, Google Ads, ironSource / LevelPlay, Mintegral, and TikTok — all open source.

---

## Quickstart

### 1. Install Node.js (`>= 22`)

Check if you already have Node.js 22+ installed (`node -v`). If not, install it for your OS (or download the LTS installer from [nodejs.org](https://nodejs.org/)):

**macOS (Homebrew)**
```bash
brew install node@22
```

**Windows (PowerShell)**
```powershell
winget install OpenJS.NodeJS.LTS
```

**Linux (Ubuntu / Debian)**
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
```

*(Restart your terminal after installing Node.js so `node` and `npx` are on your `PATH`.)*

### 2. Create a folder and connect your AI client

Create a folder for your playable (works on macOS, Linux, Windows PowerShell, and CMD):

```bash
mkdir my-playable
cd my-playable
```

Run **one** setup command for the AI client you use:

| AI Client | Command | What it configures |
|---|---|---|
| **Claude Code** | `npx @tora-editor/tora init --client claude-code` | `claude mcp add` (or `.mcp.json`) |
| **Cursor** | `npx @tora-editor/tora init --client cursor` | `.cursor/mcp.json` |
| **OpenAI Codex** | `npx @tora-editor/tora init --client codex` | `codex mcp add` |
| **Gemini CLI** | `npx @tora-editor/tora init --client gemini` | `~/.gemini/settings.json` |
| **OpenCode** | `npx @tora-editor/tora init --client opencode` | `opencode.json` |

> Add `--dry-run` to preview config changes without writing files, or `--client print` to print the MCP JSON block manually.

`tora init` automatically downloads/verifies the native binary, installs Playwright Chromium if missing, and merges `tora` into your MCP config without overwriting other servers (saving a `.bak` backup).

Verify your local binary, Playwright Chromium, workspace paths, and MCP configs, then **restart your AI coding client**:

```bash
npx @tora-editor/tora doctor
```

Once `doctor` passes, reopen your AI client in `my-playable` and say **“Create a cooking playable ad with Tora.”** The [authoring guide](docs/reference/CORE_AUTHORING.md) asks the agent to design the gameplay, interface and sound together from the first draft. Open the exported HTML to play and listen. To try a bundled example, request the [Stack & Serve starter](docs/reference/PLAYABLE_STARTERS.md) explicitly.

### 3. Build by prompting your AI agent

Open `my-playable` in your AI client and describe the playable you want:

> *"Build a 2D portrait playable ad where the player taps matching crates to fill a delivery truck before time runs out, using verified CC0 Kenney sprites and audio. Run Creative QA and show me the contact sheet and motion filmstrip."*

Or start a 3D concept:

> *"Build a portrait 3D treasure hunt using a verified CC0 chest from OpenGameArt, with bounded mesh optimization, a reward for each discovery, and a Store CTA. Inspect the rendered WebGL output before export."*

Your agent can upload studio files from your workspace (`tora_upload_assets`), search/fetch/prepare verified CC0 2D/3D/audio packs (`tora_list_assets`, `tora_fetch_cc0_pack`, `tora_prep_assets`, `tora_stage_cc0_assets`), bind GLB models and animation clips (`native.mesh3d.v1`, `animate-3d`), edit scenes atomically (`tora_edit`), run 4-viewport + motion QA (`tora_qa`), and export with optional target-budget fitting (`tora_export`).

### 4. Playtest & leave visual review notes (optional)

Launch the local browser Studio UI anytime:

```bash
npx @tora-editor/tora editor
```

Open `http://127.0.0.1:8001/?view=new` to open or import projects, create any of six starters, test your builds at phone aspect ratios, upload assets visually, and pin scoped review notes. Creation chat saves a scoped MCP handoff containing the project and request IDs for your external agent; it does not call a model or store provider credentials. Local SSE updates surface new revisions and candidates as they arrive. The lean npm installation omits showcase asset packs; use the hosted showcase or a source checkout for demos.

---

## Ad-Network Exports (7 Free Targets)

| Target | Package & Limit | Host Bridge | Automated Check Scope |
|---|---|---|---|
| **Standalone HTML5 Draft** | Single HTML | Browser | Static + 4-viewport Creative QA |
| **Unity Ads** | Single HTML, `< 5 MB` | MRAID 3.0 | Static rules + mock-host lifecycle QA |
| **AppLovin** | Single HTML, `<= 5 MB` | MRAID 2.0 | Static rules + mock-host lifecycle QA |
| **Meta** | Single HTML, `<= 2 MB` | `FbPlayableAd` | Static rules + mock-host lifecycle QA |
| **Google Ads** | ZIP (`index.html`), `<= 5 MB` | `ExitApi` | Static rules + mock-host lifecycle QA |
| **ironSource / LevelPlay** | Single HTML, `<= 5 MB` | DAPI | Static rules + mock-host lifecycle QA |
| **Mintegral** | ZIP (`<id>/<id>.html`), `<= 5 MB` | Mintegral globals | Static rules + mock-host lifecycle QA |
| **TikTok** | ZIP (`index.html` + `config.json`), `<= 5 MB` | Playable SDK | Static rules + mock-host lifecycle QA |

Unity and AppLovin require a real store URL in the project. Validate any exported artifact from the CLI:

```bash
npx @tora-editor/tora check index.html --network unity-ads-ua-playable --confirm-reviewed YYYY-MM-DD
npx @tora-editor/tora check tiktok.zip --network tiktok-ads-playable --confirm-reviewed YYYY-MM-DD
```

> **Honest QA Boundary:** Local `STATIC_PASS` and mock-host QA verify engineering compliance — not human creative approval, physical-device behavior, official ad-network acceptance, or campaign performance. Always inspect real screenshots/filmstrips, test on physical iOS/Android devices, and run each network's official preview tool before launching paid campaigns.

---

## Built-In Showcase Demos

Play all five demos in the hosted showcase or from a source checkout with `npm run dev:editor`:

| Demo | Engine Mode | Core Loop |
|---|---|---|
| **Tiny Harvest** | 2D Native + Match-3 | Cozy farm crop-matching with particle rewards, SFX/music, and Store CTA end card |
| **Traffic Tycoon** | 2D Native + Path Economy | Tap-to-dispatch intersection management with path networks and escalating feedback |
| **Mini Golf 3D** | 3D Native (`Stage3D` + `Physics3D`) | Drag-to-aim miniature golf with camera follow, bounces, capture zone, and celebration |
| **Sky Blaster 3D** | 3D Native WebGL2 FPS | Aim, lock on, and clear flying security bots across floating sky islands |
| **Vector Vault** | 3D Native Cube Maze | Orbit six cube faces and release 36 winding neon arrows before the timer expires |

The `npx @tora-editor/tora editor` package stays lean by omitting these demo asset packs. Its Demos UI is hidden unless a demo is already materialized; no broken demo buttons are shown.

---

## Contributor Setup (From Source)

Only needed if you are contributing to Tora itself. Requires Node.js `>= 22` and Rust (or pass `--prebuilt` to skip compiling Rust).

```bash
git clone https://github.com/moosama76/tora-engine.git
cd tora-engine
npm install
npm run setup
```

Common repo commands:

```bash
npm run dev:editor         # Local visual editor on http://127.0.0.1:8001
npm run mcp:tora           # Local MCP stdio server from checkout
npm run verify             # Full schema, packer, typecheck, lint, Rust, JS/browser gate
npm run test:mcp           # MCP server + editor integration tests
npm run build:website      # Static showcase site + bundled live editor (dist/website)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

---

## Documentation

- [`docs/TORA_AGENT_SETUP.md`](docs/TORA_AGENT_SETUP.md) — Detailed MCP client setup & 20-tool workflow
- [`docs/MIGRATION_0_3.md`](docs/MIGRATION_0_3.md) — Removed interfaces and 0.3.0 upgrade notes
- [`docs/PLAYABLE_BRIEF.md`](docs/PLAYABLE_BRIEF.md) — Creative, audio, and game-feel quality brief
- [`docs/TORA_CREATION_API.md`](docs/TORA_CREATION_API.md) — HTTP and document authoring contract
- [`docs/NATIVE_AGENT_TOOLS.md`](docs/NATIVE_AGENT_TOOLS.md) — Compact deterministic agent CLI

---

## Sponsor Tora

Tora and all seven ad-network exporters remain 100% open source. Monthly sponsorships and one-time donations on [GitHub Sponsors](https://github.com/sponsors/moosama76) fund maintenance, ad-network SDK updates, and creative tooling.

- **Community Backer ($25/mo):** README Backers credit, sponsor badge, feature/template voting.
- **Studio Sponsor ($250/mo):** Company logo in `README.md` & site credits, priority GitHub issue triage, early feedback access, quarterly roadmap input.
- **Enterprise Patron ($3,500/mo):** Headline partner placement, priority ad-network SDK & rule-pack updates + dedicated exporter parity, private Slack/Discord channel, monthly sync & 6 hrs/mo MCP/CI support, fast-track bug fixes.
- **Custom / One-Time Donation:** Back a specific feature or send any custom amount on [GitHub Sponsors](https://github.com/sponsors/moosama76).
