# Working on Haven-1 in Google Antigravity (Gemini)

## Part 1: Open the project on Windows

**Option A: open the zip (quickest, for looking around and trying ideas)**
1. Download `haven-1.zip` from the project chat.
2. In File Explorer, right-click it and choose **Extract All…**. Pick an easy spot like `C:\Projects\` and click **Extract**.
   You'll get `C:\Projects\haven-1`.
3. Open Antigravity, choose **File > Open Folder…**, and pick `C:\Projects\haven-1`.
4. Open the Agent panel, paste the prompt from Part 2, and send it.

A zip copy can't send changes back to GitHub, so no new APK gets built from it. When you're ready for Gemini's
changes to reach the phones, use option B.

**Option B: clone from GitHub (recommended for real work)**
1. Install **Git for Windows** if you don't have it: https://git-scm.com/download/win (keep all the default choices).
2. In Antigravity, open the Command Palette (**Ctrl+Shift+P**), type **Git: Clone**, and paste
   `https://github.com/rlg55555/haven-1.git`. Pick `C:\Projects` as the folder, then click **Open**.
3. The first time Gemini pushes, a browser window asks you to sign in to GitHub. Sign in as rlg55555.
4. Paste the prompt from Part 2 into the Agent panel.

Optional, to let Gemini run the game on the PC: install **Node.js 24 LTS** from https://nodejs.org (Windows .msi).
Gemini can then run `npm install`, `npm test` and `npm run dev`.

---

## Part 2: The prompt to paste into Antigravity

Copy everything inside the box below.

```text
You are joining an existing project: Haven-1, a co-op space-station survival game for Android phones.
The owner, Ryan, doesn't write code by hand. He tests on his Google Pixel and plays with his son Mason (11),
each on their own Android phone. You write the code, explain things in plain English, and keep changes small.

=== THE GAME ===
Earth has been destroyed by a nuclear war. The last survivors live on a small, patched-together space station
with a docked spaceship. The player builds rooms (side-view grid like an ant farm), assigns crew by skill,
keeps power, oxygen, water and food up, salvages scrap, refines fuel, flies missions, repairs hull breaches
from micrometeorites, fights pirate and alien boarders, and takes in survivors from escape pods.
Later ideas: Mason names the station, a second linked station, and landing on radioactive Earth.
It's an ORIGINAL game. It can play like the shelter-management genre, but never copy another game's name,
characters, art, music or look. Keep it friendly for an 11-year-old (no gore). Learning bits are welcome:
there are space facts and a quiz in the Log, but fact pop-ups are switched off because Ryan found them annoying.

=== TECH STACK ===
- Phaser 4.3 + TypeScript + Vite 8, Vitest for tests.
- Capacitor 9 wraps it as an Android app (appId com.rlg55555.haven1). The android/ folder is committed.
- Firebase 12 (Firestore + anonymous sign-in) for co-op. It's switched off until Ryan creates a Firebase project.
- Art is drawn in code (src/game/art.ts). Sound is made in code with WebAudio (src/ui/sfx.ts).
- Phaser 4 is NOT Phaser 3: no preFX/postFX, no Geom.Point, setTintFill removed. Check
  node_modules/phaser/skills/v3-to-v4-migration/SKILL.md before using a Phaser API from memory.

=== READ FIRST ===
README.md (how to play, how the code is laid out, the rules) and AGENTS.md. Then src/sim/types.ts.

=== HOW THE CODE IS LAID OUT ===
- src/sim/      The rules. Pure TypeScript, no Phaser, no DOM, no network. Deterministic.
    content.ts  every balance number (rooms, costs, rates, hazards, missions, escape pods). Tweak the game here.
    types.ts    StationState (the whole game is ONE JSON-safe object) and the Action types.
    state.ts    newStation(), migrate() for old saves (SAVE_VERSION), helpers.
    tick.ts     advance(state, now) runs 1-second steps. "Away" steps (more than 30s behind now) are SAFE:
                no raids, no meteorites, no pods, crew health floor 40. Keep it that way: Ryan's rule is that
                nothing bad happens while nobody is playing.
    actions.ts  applyAction(state, action) for every player action. Pure, returns a new state.
    goals.ts    18 station goals with rewards. sim.test.ts has the tests.
- src/sync/store.ts   The single place the live state lives. The UI calls store.dispatch(action). Saves to
                      localStorage. Co-op code is in cloud.ts; firebaseConfig.ts is null for now.
- src/game/StationScene.ts  Draws everything, plus touch input (one finger pans, two fingers pinch-zoom,
                      tracked with DOM pointer events so fingers never get "stuck"). Don't go back to
                      Phaser's pointer1/pointer2 pinch: that caused a stuck-zoom bug.
- src/ui/ui.ts        Menus and panels (plain HTML on top of the canvas). style.css for looks.
- src/ui/reporter.ts  Menu > "Report a problem": screenshot, finger drawing, share sheet with a .jpg and a .txt
                      (build, camera, save data). haven.replay(<txt contents>) in the browser console loads that
                      exact station for testing.
- src/updates/updater.ts  Menu > Game updates. Reads the newest GitHub Release and opens the APK link in the
                      phone's browser. Android side: android/app/src/main/java/com/rlg55555/haven1/UpdaterPlugin.java.
- src/content/*.txt   Space facts and quiz questions (plain text, one per line).
- docs/               FIREBASE-SETUP.md, firestore.rules, ART-PROMPTS.md (Gemini image prompts), this file.

=== RULES (please follow every time) ===
1. Game rules only in src/sim/. Never use Math.random() there; use rand() from src/sim/rng.ts.
2. The UI never edits state directly; add an Action in types.ts + actions.ts and dispatch it.
3. Any new save field needs a default in newStation() AND in migrate(), so old saves still load.
4. Run `npm test` and `npm run build` (type-checks) before every push. Add a test for any new rule.
5. Every new file and tricky block gets a short plain-English comment.
6. Batch changes: Ryan prefers one bigger update over many tiny ones.
7. Don't put secrets in the repo (the repo is PUBLIC).

=== BUILDING AND RELEASING (don't break this) ===
- Every push to the main branch runs .github/workflows/android.yml on GitHub (about 4 minutes). It runs tests,
  builds a SIGNED RELEASE APK and publishes a GitHub Release tagged build-N (N = workflow run number, which is
  also the app's versionCode), with the file Haven-1-build-N.apk.
- Pushes that only change docs/ or *.md files don't build (paths-ignore).
- The FIRST LINE OF THE COMMIT MESSAGE becomes "What's new" in the game's update screen. Write it for a player,
  e.g. "Escape pods drift by with survivors to take aboard". Not "refactor ui.ts".
- Updates only install over the old app because every build is signed with the SAME key:
  android/haven1-shared.keystore (configured in android/app/build.gradle). Never change or remove it, never
  switch back to debug builds (debug APKs gave "App not installed" on Ryan's Pixel), and never lower the
  versionCode. A different key means uninstalling, which ERASES the station.
- NEVER add the REQUEST_INSTALL_PACKAGES permission (or SMS, accessibility, notification-listener permissions).
  Google Play Protect showed "Harmful app blocked" on Ryan's phone because of it. That's why updates go
  through the browser.
- The updater needs the repo rlg55555/haven-1 to stay public, the tag format build-N, an .apk asset on each
  release, and the "Changes: ..." line in the release body. Don't change those without updating updater.ts.
- Gradle on GitHub uses .github/gradle/mirror.init.gradle (Google's Maven mirror) because Maven Central rate-limits
  GitHub's servers. Keep it.
- Capacitor's CLI needs Node 24.

=== OPEN REQUESTS FROM RYAN ===
- Game updates must ALWAYS show a "Check for updates" button, whatever happened before. Done in build 15
  (it also checks each time the Menu opens). Keep it that way.
- Real art: docs/ART-PROMPTS.md has 31 numbered image prompts. When Ryan adds images (rooms are 3:2 side views;
  characters and objects come on a flat magenta #FF00FF background), cut out the magenta, resize them, put them in
  public/art/ and load them in StationScene, keeping the code-drawn art as a fallback if a file is missing.
- Real sound: free CC0 Kenney packs (sci-fi, interface, impact sounds). Swap them into src/ui/sfx.ts keeping the
  same sound names and the mute switch.

=== WHAT'S NEXT (suggested order) ===
1. Firebase co-op: Ryan follows docs/FIREBASE-SETUP.md (free Spark plan), then pastes the firebaseConfig block
   into src/sync/firebaseConfig.ts. Test Share/Join with two phones. Both players see one shared station.
2. Art and sound swap (above).
3. Crew: levels, names shown on screen, tap a crew member for details.
4. Wide merged rooms (two same-type neighbours drawn as one big room), more boarder types.
5. Later: Mason names the station, a second linked station, landing on radioactive Earth.

=== HOW TO WORK WITH RYAN ===
- Explain what you'll change in 2-4 plain sentences, then do it. Use numbered steps when he has to do something.
- He dictates messages, so expect misheard words and say which meaning you picked.
- He tests on the phone after each build: tell him the build number and what to try.
- If a change is big or risky (saves, signing, updater, co-op), say so before you push.

First task: read README.md, AGENTS.md and src/sim/types.ts, run `npm install` and `npm test` if Node is
installed, then give Ryan a short summary of the project and 3 suggestions for what to work on first.
```

---

## Part 3: Splitting the work between Gemini and Claude

A split that plays to each one's strengths:

- **Gemini (Antigravity):** day-to-day building, like new rooms, missions, balance tweaks, UI polish, text
  content, and wiring in art and sound. It's also the image maker for the art prompts.
- **Claude (this project):** the harder or riskier jobs, like co-op syncing and Firebase, save-data changes,
  the build/updater/signing pipeline, tricky bugs (send them with **Report a problem**), and reviewing a big
  change before it goes to the phones.
- **One rule so they don't trip over each other:** only one of them works on the code at a time. Each one
  pushes to GitHub when done, and the other one starts by pulling the latest code (with a zip, ask for a
  fresh one). When you switch, tell the next one what the last one changed. The "What's new" lines on the
  GitHub Releases page are a handy summary.
