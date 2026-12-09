# Win effects and calls to action

Make the win draw attention to what the player achieved. Once the result reads clearly, make the primary CTA the most inviting thing to tap. Design both moments on the first generation.

## 2D wins

Draw a small palette from the game's artwork. Vary particle size, angle, and timing, and leave clear space around the achievement and primary Store CTA. Use a local burst when a specific object completes the goal. Spread the celebration more broadly when the whole scene is the achievement.

## 3D wins

Release particles from the winning object in world space. Give them lift, outward spread, tumble, and depth so they remain grounded in the scene as the camera moves. Reserve the strongest effect for the final win.

## CTA and Entertaining End Cards

Every playable needs a reachable win and a reachable lose/timeout outcome. Include a deadline fallback even when a loss can also result from mistakes or running out of lives. Use game-specific artwork and one primary Store CTA in both outcomes.

- **Compose the win around the final action.** Show the player's achievement through crisp hero artwork or a live game scene. Build the payoff around a specific reaction, such as a car pulling away, a completed stack settling, or the camera revealing a newly finished table. A local burst or a screen-wide celebration can support the action. Match the sound to the moment and reserve the strongest feedback for success.
- **Make the timeout readable on its own.** Show what remains or where the player stopped. Pair a brief recovery line with a quieter treatment and the same clear path to the Store.
- **Style the Store button for the game.** Keep its label crisp, give the touch target strong contrast and visible press feedback, and place it where it reads naturally in the composition. A steady, high-contrast button can suit a track marking or order ticket. `shiny-cta`, `pixel-cta`, and looping pulse or float are available where the art direction calls for them. Keep playback resets in the host or review tooling and reserve the end card's only visible action for Store.

Inspect packaged playback from the last move through the settled ending, then check the idle and partial-progress timeout paths. Review portrait, landscape, the smallest supported phone size, muted play, and reduced motion. Read the result with the headline covered and check that the Store label stays legible through the full animation. Host/review `restart()` resets presentation effects. Only a deliberate CTA tap opens the store.

## Reference examples

- **Traffic Tycoon** uses rotating confetti around its completed scene. Use this as a reference for a broad celebration when the whole scene is the achievement. [Local win capture](../../../reports/T028/browser/victory.png)
- **Mini Golf** sends pieces up from the cup, so the ball's final destination visibly causes the celebration. [Win capture](../../../docs/evidence/T029/screenshots/victory.png)
- **Tiny Harvest baseline** puts identical cream squares under the achievement in a spiral that resembles a spinner. Its cream button blends into the text and borders. For the completed farm, use a screen-wide shower that clears before the primary action appears. Give the primary action a distinct gold pixel-art face. [Local baseline win capture](../../../reports/tiny-harvest-polished/payoff.png)
