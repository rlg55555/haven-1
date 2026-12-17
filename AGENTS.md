# Notes for AI coding assistants (Gemini, Claude, etc.)

Read README.md first, especially "Rules for anyone changing the code".

- Stack: Phaser 4 + TypeScript + Vite, wrapped for Android with Capacitor. Firebase Firestore (anonymous auth) for co-op.
- `npm test` (Vitest) must pass. `npm run build` must pass (it type-checks first).
- Keep `src/sim/` free of Phaser, DOM and network code, and deterministic (use `rand()` from `src/sim/rng.ts`).
- The owner does not code by hand. Keep changes small and well commented in plain English.
- Balance numbers live in `src/sim/content.ts`. Text content lives in `src/content/*.txt`.
- Phaser 4 has API changes from Phaser 3 (no preFX/postFX, no Geom.Point, setTintFill removed). See node_modules/phaser/skills/v3-to-v4-migration/SKILL.md.
- Never add REQUEST_INSTALL_PACKAGES (or any install/SMS/accessibility permission): Google Play Protect blocks the sideloaded app. Updates go through the browser.
