# Drag and gesture pack

Use `drag` with `drop-zone` for slotted sorting, item-on-item merging, card play, and occupied-slot exchange. A draggable `tag` is matched against a zone's `acceptTags`; an empty accept list accepts every item. Item drop zones take priority over background slots, then paint order and center distance.

`capacity:0` is unlimited. Full zones resolve with `onOccupied:'reject'`, `'swap'`, or `'emit'`. Center snapping, drag rejection, and return motion are deterministic. Occupancy is released when items leave, hide, or despawn. Merge bindings can use `selfInstanceId`/`otherInstanceId` semantics through `despawn:'both'`, then spawn the upgraded item at the drop target or midpoint. Despawn events whose instances no longer exist are not replayed.

Use `swipe-input` for four-direction gestures, `hold-charge` to integrate a declared numeric variable while pressed, and `virtual-joystick` for analog thumbstick control (`mode: 'fixed' | 'floating'`, `radiusPx`, `deadZone`, optional `axisXVariableId`/`axisYVariableId`/`angleVariableId`/`magnitudeVariableId`, or direct 2D `moveComponentId` + `moveSpeed`). `virtual-joystick` supports multi-touch routing so a player can steer with one thumb while tapping buttons or looking with another pointer. `dragMode:'anywhere'` makes the whole stage the input surface; `'on-component'` limits input to its component. Pointer release, drag start/drop/reject, joystick start/end, swipe, hold start/release, and contact end are separate event sources.

Use `moveToComponent` and `returnToOrigin` for deterministic eased movement. `spawnAt` can target self, other, midpoint, pointer, or the authored target. Keep legacy defaults when optional targeting fields are unnecessary.

## Merge grids

Attach one `merge-grid` to a live `native.group.v1`. The board has `rows`/`columns` (each 1–6), local `cellWidth`/`cellHeight`, optional `gapPx`, and `maxTier` (2–12). `tierPrototypeIds` must contain exactly one distinct, same-scene 2D prototype per tier, ordered from tier 1 through `maxTier`. Optional `scoreVariableId`, `highestTierVariableId`, and `occupiedCountVariableId` must reference numeric variables.

Dropping onto an empty cell moves the tile. Dropping onto a different tier swaps the two tiles. Dropping onto the same tier below `maxTier` atomically removes both sources, creates the next tier in the target cell, adds `2 ** (newTier - 1)` to the score, and emits `gridMerge`. Equal max-tier tiles do not merge. Invalid drops and equal max-tier drops snap back. Reaching `maxTier` emits `gridMaxTier`; filling every cell emits `gridFull`. These event records use `behaviorId` for the grid behavior.

Use `{kind:'spawnInGrid',behaviorId,tier?}` to spawn tier 1 (or an explicit valid tier) in the first empty row-major cell. A full board returns no spawn. `merge-grid.mjs` exposes deterministic `createMergeGrid` helpers for cell hit testing, moves, swaps, merges, snapshots, and reset; native instance allocation and variable/event dispatch are injectable.

Creative QA recognizes real drag/drop, swipe, and hold gestures. Still inspect touch feel, occupied-slot feedback, snap animation, reset behavior, and small-phone target sizes in the packaged result.
