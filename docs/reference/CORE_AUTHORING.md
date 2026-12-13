# Tora core authoring

Native projects are editable Creative Project `2.1.0` documents running on `tora-native/1.0.0`. Authors supply declarative records only: no functions, property paths, executable JavaScript, custom shaders, or runtime source.

## Mandatory Tora-only rule (no off-engine HTML)

Every playable ad authored with Tora MUST be created, edited, QA'd, and exported exclusively through Tora's native pipeline (`tora_create` / `tora_compose_starter`, `tora_edit`, `tora_qa`, and `tora_export`) so the result is a real, editable `.tora.json` project running on `tora-native`. NEVER bypass Tora by hand-writing standalone HTML, custom JavaScript, Canvas, WebGL, or custom game loops outside Tora. If a requested mechanic cannot be expressed using the contracts, behaviors, events, and actions reported by `tora_capabilities`, STOP and report the exact missing Tora engine capability to the user rather than silently falling back to off-engine HTML.

## First draft, even for a one-line concept

Take the creative decisions in the existing asset plan. The user should never need to request original UI or sound separately.

1. **Play the decision through.** Name the first choice, what happens if the player ignores it, how priorities change and the specific sight and sound earned at the finish. In a defense game, demonstrate that changing the order of play can save something at risk. In a sorting game, let the finished arrangement be the reward. Derive the arc from the game.
2. **Design before search.** Compare two plausible directions at phone size. Sketch the opening, busiest moment and ending together. Pick a recognizable hero silhouette, a motif from the world that communicates state in the interface, and a musical phrase with distinct cues for action, consequence and outcome. Record why the chosen approach works for this brief and how to make or source each part.
3. **Start original themes with `tora_create`.** Preserve intentional choices in revisions. Samples demonstrate mechanics and layout math. Never silently carry their art, control arrangement, outcome, music or cues into new work. Check `roles` and `inheritedRoles` when adapting an explicit starter. If discovery is empty, create original material, use studio uploads or obtain verified theme-specific assets. A cached result or different filename says nothing about creative fit.
4. **Prove one playable exchange.** Export a representative scene with finished art, live input and synchronized sound. Compare two choices in both orientations. Check the state change with labels covered and sound muted. Listen to the packaged mix after interaction, including rapid taps, loop seams and the final payoff. Check a recording has an audio stream before using it for listening. If listening is unavailable, say so. Automated audio checks and silent footage cannot judge the mix.
5. **Revise before expanding.** If a demo could use the same HUD, ending or signature cue sequence unchanged, redesign it. Check the source, framing and timing before adding effects. Use this same comparison on affected states during scoped review.

## Required workflow

1. Read the production, playable, win/CTA, and UI briefs returned with this guide. They remain authoritative.
2. Discover exact contracts before editing. Use `tora_capabilities({packs:[...]})` for only the mechanics you need. Use `tora_brief({packs:[...]})` for the matching guides. `full:true` returns the complete authoring reference.
3. Apply the first-draft process above. Create or inspect a project and retain its exact `{revisionId,contentHash}`. Build edits as `tora-transaction-1` operations. Preview them, review effects and dependency removals, list every intended changed record in `scope`, then commit the exact preview digest. Reinspect stale revisions rather than replaying edits.
4. Use assets with clear commercial-use rights — studio uploads, custom/generated assets, or verified third-party/CC0 libraries. Keep one visual style family per playable; audio may use a separate compatible family. Preserve provenance, rights, and hashes, and upload through the asset operation.
5. Render, run Creative QA, export, and inspect actual packaged screenshots and motion. Automated QA is not human visual approval, device testing, campaign-effectiveness evidence, or official network acceptance.

## Transaction and delivery essentials

- Native documents contain scenes, components, variables, gameplay behaviors, shared event sources, ordered event bindings, assets, and a store destination. Component transforms are local affine matrices; scene membership and world transforms are derived.
- Preview and commit enforce exact revision identity. Deleting shared records can remove dependent records; inspect `preview.effects` before commit.
- Creative QA checks static audio/text rules and exercises opening and primary input at `320×568`, `390×844`, `768×1024`, and `844×390`, with a 150 ms primary-response limit. It follows normal inputs to declared end cards, checks the Store CTA in a mock host, and exercises declared timeouts from a fresh load. A manually selected scene or state hook provides layout evidence only.
- Standalone HTML is a draft. Unity Ads and AppLovin exports use host-injected MRAID and the pinned trusted runtime. Run `playable-cli artifact check` on each exact exported file; static success is not official network acceptance.
- Configure a real HTTPS Google Play or App Store destination before campaign use. Only a deliberate trusted CTA release may open the store. Audio starts muted until permitted interaction.
- Set optional `delaySeconds` (0–10 seconds) on `changeScene` to start a reveal delay from the event that executes it. The first delayed change in a scene stays scheduled through repeated input and is cleared by leaving the scene or restarting. Use a separate deadline timer for timeout.
- Replay resets runtime state without rewriting authored data. Runtime instances never enter authoring history.

## Domain pack index

| Pack | Load for |
|---|---|
| `core` | Always included: visual contracts, layout, tap/drag/motion, colliders, timers, single and sequenced animation, emitters, audio, camera, meters, variables, and common actions |
| `drag-gestures` | Drop zones, merge grids, item merge/swap semantics, swipe input, hold charge, pointer/drag/contact-end events |
| `entities-targeting` | Per-instance state, deterministic random values, steering, launch targeting, instance actions and comparisons |
| `canvas-physics` | Erase masks, drawn strokes, 2D bodies, aim/capture/oscillation, distance joints, slicing and mask events |
| `match-board` | Match-3 boards and tiles, match outcomes, board reset/hint/asset actions |
| `path-network` | Node/edge routing, agents, gates, path events and actions |
| `3d` | 3D stages, meshes, lane/crowd runners and gates, 3D physics, aiming, capture, and oscillation |

Pack guides are intentionally concise. Exact property descriptors, bounds, defaults, operations, limits, conditions, variable types, and targets come from the capability registry rather than prose examples.

## Finding assets

Search with `tora_list_assets`. Use `kind:"font"` for bundled OFL typefaces or `includeRemote:true` for [CC0 candidates](CC0_PROVIDERS.md). Verify remote candidates with `tora_fetch_cc0_pack`. Stage verified sources with `tora_stage_cc0_assets` to retain the license and provenance. Known demos stay out of discovery and fallback suggestions unless you set `includeLegacyDemos:true`. Existing source IDs still resolve. Check [example roles](PLAYABLE_STARTERS.md) before retaining any sample material.

## Animation sequences and asset slots

`animation-sequence` plays 1–16 ordered keyframe steps. Each step declares `property`, `to`, and `seconds`, with optional `from`, `fromCurrent`, `delay`, and `easing` (`linear`, `ease-in`, `ease-out`, `ease-in-out`, or `back-out`). `from` defaults to 0; `fromCurrent` captures the live property when that step begins and cannot be combined with `from`. Delays hold the step's starting value. `loop:true` restarts after the last step. `animate` and `stopAnimation` accept both `animation` and `animation-sequence` behavior IDs. Every completed cycle emits `animationComplete` with that sequence's `behaviorId`. Property ownership matches single animations: Z/rotation/scaleZ properties require `native.mesh3d.v1`, and `fromCurrent` is limited to the supported live position, rotation, and opacity fields.

`merge-grid.mjs` also exports `createAnimationSequence` for deterministic standalone playback through injected property `read`/`write` callbacks.

Assets may use `image/webp` anywhere an image MIME is accepted, including mesh texture overrides. `native.text.v1` and `native.button.v1` accept `{slotId:'font',assetId}` only when that asset is `font/woff2`; their `source` slot accepts `image/*` or `audio/*` assets. `setAsset` can target the `font` slot on those same contracts. Embedded font delivery records are capped at 256,000 bytes. The runtime registers the font from embedded bytes without a Blob URL and retains the authored `fontFamily` as fallback.

## Core authoring limits and safety

Discover current numeric limits programmatically. Runtime execution budgets are fixed independently of authored collection caps. Large event/action chains terminate with diagnostics rather than running unbounded. Component, variable, behavior, event, asset, scene, path, and store references must resolve and have compatible types.

Keep touch targets at least 44 CSS px, preserve ad-SDK overlay corners, and test portrait and landscape. Provide reachable win and timeout outcomes with concise copy, crisp game-specific artwork, and one legible Store CTA with visible press feedback. Compose win motion and sound around the achievement. Local effects, a world reveal, or full-screen confetti can each support the payoff. Keep replay in host and review tooling.
