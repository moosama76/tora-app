# Finding and staging CC0 assets

Search for the material your scene needs. For example, a dockside game could use weathered timber, a nylon guitar note for a reward and a wooden percussion cue. Audition the cues in context and inspect silhouettes and lettering at phone size. A verified license establishes reuse rights. It cannot establish a creative fit.

## Authoring flow

1. Call `tora_list_assets` with `query`, `kind` and `includeRemote:true`. Use `mesh` for 3D, `sprite` for images or `audio` for sounds. The local `font` search uses separate OFL notices. A candidate in `remotePacks` has `licenseVerified:false`. Keep the provider name and any returned `credit` visible when presenting live results.
2. Pass a candidate's exact `sourceUrl` to `tora_fetch_cc0_pack`. Narrow the selection with `fileFilters` and `maxFiles`. Inspect the receipt, including source, author, license, filenames and any `skippedModels`. Use an ID from `files`, never a candidate URL, for staging.
3. Call `tora_stage_cc0_assets` with the project `id`, current `expected` revision and hash, and `items` such as `[{"sourceId":"<returned file id>","assetId":"crate"}]`. The cache retains the verified source archive and model masters. Staging records provenance, source hashes and dependency lineage. No provider requests are needed by the exported playable.
4. When discovery or a download fails, read `warning` and `advisory`. Try more specific search terms, produce original material or import a rights-cleared source. Search hides known demo packs and recorded mirrors before limiting suggestions. Cached results and failed-fetch fallback also exclude known samples. A broad search can still include verified files from another project. Look for the cache advisory and search by motif, sound or style family before staging. Set `includeLegacyDemos:true` only when deliberately revisiting demos. Explicit IDs keep working for existing projects.

## Supported sources

| Provider | How to select useful material | Evidence and limits |
| --- | --- | --- |
| [Kenney](https://kenney.nl/assets) | Search for sprites, UI, models, music or effects. Filter by filename to stay within one pack. | Check the nearest archive license for the asset and its dependencies. |
| [Quaternius](https://quaternius.com/) | Search for 3D packs and inspect available model names and animations. | Verify CC0 on the pack page or in the archive. External download hosts may require workspace import. |
| [OpenGameArt](https://opengameart.org/) | Search for specific effects, loops, UI or props. | Confirm the actual submission's license. Mixed and conflicting license declarations are rejected. |
| [KayKit](https://github.com/KayKit-Game-Assets) | Search for furniture, dungeon, city, medieval, Halloween, space, restaurant, prototype, adventurers or skeleton models. | Only ten named official 1.0 repositories are accepted. The ZIP must provide scoped [CC0 evidence](https://raw.githubusercontent.com/KayKit-Game-Assets/KayKit-Furniture-Bits-1.0/main/addons/kaykit_furniture_bits/Assets/LICENSE.txt). Forks and paid editions are excluded. |
| [Poly Haven](https://polyhaven.com/our-api) | Search for a prop as a mesh or material as a sprite. A texture fetch defaults to the 1k diffuse JPEG. Use a filename filter such as `_nor_gl_` for a different map. | Powered by Poly Haven. Verify [the provider's published grant](https://polyhaven.com/llms.txt), [asset license](https://polyhaven.com/license), per-asset metadata, file paths, sizes and checksums. The model importer uses 1k glTF with the declared buffers and textures. |
| [Meta Open Sound](https://github.com/facebookincubator/Meta-open-sound) | Search audio for piano, steel guitar or nylon guitar. Choose individual notes to create a new musical phrase. | Only the three CC0 instruments in the [catalog](https://github.com/facebookincubator/Meta-open-sound/blob/main/catalog.json) are enabled. Check each collection's manifest, LICENSE and published SHA256SUMS. The CC BY Oculus effects are excluded. |

## Fetch examples

Use one JSON object per `tora_fetch_cc0_pack` call.

```json
{"sourceUrl":"https://github.com/KayKit-Game-Assets/KayKit-Furniture-Bits-1.0","kind":"mesh","fileFilters":["armchair.gltf"],"maxFiles":1}
```

```json
{"sourceUrl":"https://polyhaven.com/a/wooden_crate_01","kind":"mesh","maxTextureSide":256}
```

```json
{"sourceUrl":"https://polyhaven.com/a/wood_table_001","kind":"sprite"}
```

```json
{"sourceUrl":"https://github.com/facebookincubator/Meta-open-sound/tree/main/systems/instruments/meta-piano","kind":"audio","fileFilters":["Vel02_C4_01.ogg"],"maxFiles":1}
```

Meta Open Sound serves OGG samples. Without filters Tora fetches one middle C for audition. A filtered request selects at most eight samples. Use the [instrument manifest](https://github.com/facebookincubator/Meta-open-sound/blob/main/systems/instruments/meta-piano/manifest.json) for note and velocity names, replacing the WAV extension with `.ogg`. Decoding requires FFmpeg or GStreamer with the relevant Opus or Vorbis decoder and LAME.

Poly Haven integrations use the public API with an identifying user agent and show “Powered by Poly Haven” in live results under the [API terms](https://github.com/Poly-Haven/Public-API/blob/master/ToS.md). The published CC0 assets themselves need no in-game attribution. Tora accepts up to 16 files totaling 12 MiB for each generated Poly Haven source bundle. Larger or unsupported assets may need offline preparation. A 3D delivery must still fit 700,000 bytes, with at most 1,024 pixels per texture side and an 8 MiB aggregate decoded texture budget. If resizing is permitted, Tora fits the maps together and keeps the original inputs in the source archive. Use `preserveResolution:true` to reject conflicting limits.

## Manual imports

For external downloads, unsupported licenses and providers such as [Poly Pizza](https://poly.pizza/docs/tos), use a permitted manual download. Verify the individual file's commercial rights, keep any attribution or notice, record its creator, URL and original hash, and use `tora_prep_assets` or `tora_upload_assets` from the workspace. Avoid labeling a file CC0 based on search results or a site-wide assumption. The downloader rejects arbitrary hosts, GitHub repositories and raw CDN links as pack sources.
