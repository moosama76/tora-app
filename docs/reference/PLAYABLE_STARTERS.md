# Explore the editable Tora examples

For a new theme, follow [CORE_AUTHORING](CORE_AUTHORING.md) and begin with `tora_create`. For an explicit demo, call `tora_brief` and `tora_starters` to inspect the mechanics and inherited roles. Pass a fresh project ID and starter ID to `tora_compose_starter`.

```json
{
  "id": "burger-order",
  "starter": "stack-and-serve",
  "name": "Burger Order",
  "deliver": true
}
```

All six starters include gameplay, a reachable win, a deadline or loss outcome, game-specific end-card artwork, responsive portrait/landscape layouts, audio-visual feedback, and one Store CTA.

| Starter | Display name | Play style | Art roles |
|---|---|---|---|
| `stack-and-serve` | Stack & Serve | Drop five 3D burger ingredients onto a plate. | `burger`, `plate`, `frying-pan`, `pot` |
| `tap-targets` | Pit Stop Dash | Tap four cars as they reach their pit boxes. | `blue`, `red`, `yellow`, `green` |
| `tap-targets-3d` | Bistro Rush | Tap four projected 3D dishes on a counter. | `target1`–`target4` |
| `drag-sort` | Crate Sort | Drag three produce crates into matching drop zones. | `crate`, `carrot`, `corn`, `tomato` |
| `match-three` | Harvest Match | Complete three swaps on a deterministic crop board with cascading rewards. | `crate`, `carrot`, `corn`, `tomato`, `eggplant`, `pumpkin` |
| `lane-rush-3d` | Squad Gate 3D | Steer a crowd through three paired arithmetic gates and finish with 20 runners. | `runner` |

Crate Sort uses `drag`, `drop-zone`, `tutorial-hand`, and `animation-sequence`. Harvest Match uses `match-board`, `match-tile`, `emitter`, and escalating audio pitch. Squad Gate 3D uses `lane-runner-3d`, `crowd-swarm-3d`, `gate-3d`, and `ui-anchor-3d`; its finish requires all three gates and at least 20 squad members, while the normal starter deadline remains the fallback outcome.

## Customize a starter

The starter can use a different palette (`background`, `surface`, `ink`, `accent` as six-digit hex colors), win or timeout title, or CTA label. Pass `durationSeconds` from 10 to 60 and `winHoldSeconds` from 0.25 to 3 to tune the timing. The win hold begins when the last goal is completed. Titles and CTA labels are up to three words and 24 characters. Headline and button text require a contrast ratio of at least 4.5:1 against their respective backgrounds.

The `art` and `audio` options accept asset IDs from Tora's verified CC0 local catalog or remote cache. Only roles belonging to the selected starter are accepted, and art remains in a single style family. The audio roles are `music`, `step`, `win`, and `loss`. Add the real Store URL via `androidUrl` when supplied with the brief.

Supplying either media map starts an adaptation. Assign every art and audio role, or set `includeLegacyDemos:true` to deliberately retain the omitted samples. Otherwise `E_STARTER_INHERITED_ROLES` lists the missing roles and sources without creating the project. The resulting draft reports `roles` and `inheritedRoles`. Inspect the objective, interface, cue timing and endings even when every asset is new.

The burger model for Stack & Serve must have the named nodes `bun-bottom`, `patty`, `cheese`, `salad`, `tomato`, and `bun-top`. Bistro Rush and Squad Gate 3D normalize valid GLB models automatically; Tiny Farm sprites are rendered with pixel smoothing disabled for crisp puzzle and end-card art.

## Delivery and review

With `deliver: true`, Tora uses the same composition flow for every starter and saves the HTML, editable project bundle, and packaged QA evidence together in a new folder named after the project with a `-draft` suffix. Open the draft and review its gameplay, sound, win, and timeout end cards at 320×568, 390×844, 768×1024, and 844×390.

If you make further edits, run `tora_qa` with `recordVideo: true`, inspect the full-size screenshots and playback, and use `tora_export` to update your deliverables. Engineering checks, visual approval, physical-device testing, and official network acceptance are separate verification steps.

## Preserved Crop Sort projects

Existing Crop Sort projects remain editable native documents. Each crop has a `drag` tag. Its matching crate has a one-capacity `drop-zone` with `acceptTags` and `onOccupied:"reject"`. Correct drops snap and score through `dragDrop`. Rejected drops use `returnToOrigin`. Idle drag guidance, responsive layouts, licensed audio, win and timeout scenes, and Store CTAs are preserved in the repository fixture `source/fixtures/crop-sort.tora.json`.

The sorting compatibility adapter supplies `shorter-hook`, `easier-win` and `high-contrast-cta` variant overlays. The easier preset changes the timer, initial time and meter range together. QA plays all three real pointer drags and prepares timeout with a rejected drag. Use generic native operations for production editing and review.
