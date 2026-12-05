# Start an editable Tora playable

Call `tora_brief`, then `tora_starters` to see the play styles. For a simple cooking brief, one call builds a complete editable draft with licensed burger models and audio, a win reveal, a timeout, and a Store CTA.

```json
{
  "id": "burger-order",
  "starter": "stack-and-serve",
  "name": "Burger Order",
  "deliver": true
}
```

Pass that object to `tora_compose_starter`. For a 2D tap-and-collect challenge, use `tap-targets` to start with four toy race cars arriving in different pit boxes. For a 3D direct-tap playable with multiple tappable 3D objects, projected `ui-anchor-3d` touch rings, and portrait/landscape camera framing, use `tap-targets-3d` (`art` roles `target1`–`target4` accept any valid CC0 GLB models, normalized automatically onto the counter). Choose a fresh ID for each project.

The starter can use a different palette (`background`, `surface`, `ink`, `accent` as six-digit hex colors), win or timeout title, or CTA label. Pass `durationSeconds` from 10 to 60 and `winHoldSeconds` from 0.25 to 3 to tune the timing. The win hold begins when the last goal is completed. Titles and CTA labels are up to three words and 24 characters. Headline and button text require a contrast ratio of at least 4.5:1 against their respective backgrounds.

The `art` and `audio` options accept asset IDs from Tora's verified CC0 local catalog or remote cache. Keep art in a single style family. The burger model must have the named nodes `bun-bottom`, `patty`, `cheese`, `salad`, `tomato`, and `bun-top`. The audio roles are `music`, `step`, `win`, and `loss`. Add the real Store URL via `androidUrl` when supplied with the brief.

With `deliver: true`, Tora saves the HTML, editable project bundle, and packaged QA evidence together in a new folder named after the project with a `-draft` suffix. Open the draft and review its gameplay, sound, and end cards. If you make further edits, run `tora_qa` with `recordVideo: true` and use `tora_export` to update your deliverables.
