# Haven-1

A co-op space station survival game for Android phones, made by Ryan and Mason.

> The bombs fell and Earth is gone. A handful of survivors hold on in Haven-1, a
> fledgling space station with a small ship docked to it. Salvage space junk,
> grow food, keep the air flowing, patch the holes that micrometeorites punch in
> the hull, and fly the ship out for supplies and survivors.

This is the **first playable prototype**. All art is simple shapes for now.

## How to play
- The bar at the top shows **power, oxygen, water, food, scrap, fuel and research data**, with how fast each is going up or down per second.
- **Tap a room** to see it, add crew, upgrade it, or remove it.
- **Drag a crew member** onto another room to move them. Each crew member has three skills
  (ENG engineering, SCI science, PIL piloting). Put them where their best skill counts.
- **Move around**: one finger drags the view, two fingers pinch to zoom. The round ⌖ button (bottom right) shows the whole station again.
- **Escape pods**: survivors drift by in pods (often at first, rarer once you have 8+ crew). Tap the cyan alert or the pod to see who's inside,
  then **Take aboard** or **Pass**. Each needs a free bunk: the Command Deck sleeps 6, each Crew Quarters level adds 4. Pods can carry
  a little loot, and now and then a stowaway pirate. Pods only come while someone is playing, and drift away after 2 minutes.
- **Build**: pick a room, then tap a glowing **+** spot. Rooms cost scrap. Build a **Salvage Bay** early.
- **Hull breaches**: a micrometeorite punches a hole every few minutes. Air leaks and the room stops.
  Crew in the room fix it (engineers fastest), or tap **Patch now** for scrap.
- **Boarders**: every so often pirates (later, aliens too) break in. The room they're in stops working, and
  if nobody fights them they steal scrap and food and move to the next room. Put crew in that room to fight;
  engineers and pilots hit hardest. Guards in a **Security Post** join every fight. Beat them for loot.
- **Danger**: a breach or a raid spreads if nobody deals with it. Crew resting in the Command Deck fix breaches in rooms where nobody works.
- **Injuries and death**: at zero health someone is in critical condition. A crewmate has three minutes to start treating them (tap the red strip), or they die for good. The timer only runs while someone is playing, and the last two crew always survive.
- **Mission decisions**: the ship radios for orders during a flight. With no answer in two minutes, the crew pick the careful option.
- **Goals**: the purple bar under the resources is your next goal. Finish it for a reward; there are 18 so far (`src/sim/goals.ts`).
- **Ship**: pick 1 to 3 crew and a destination (Debris Field, Ice Asteroid, Pirate Hideout, Derelict Freighter).
  More crew carry more cargo but burn more fuel. Each trip shows its danger: trouble hurts the crew and loses half
  the cargo. A good pilot (PIL) lowers the danger.
- **Rooms**: tap a room to upgrade it (up to level 3: faster output and an extra crew slot each level). Two rooms of the same
  kind side by side link up for +20% each. Crew slowly get better at the skill their room uses.
- **Report a problem** (top of the Menu): shows a picture of the screen from just before the Menu opened. Circle the problem with a
  finger, say what went wrong, tap **Send report** and pick the Claude app. The details file holds the build, camera and save data;
  to test a fix on that exact station, open the browser version and run `haven.replay(<details file text>)` in the console
  (code: `src/ui/reporter.ts`, Android side `shareReport` in `UpdaterPlugin.java`).
- **Sound**: made in code (`src/ui/sfx.ts`); Menu has an on/off switch.
- **Log**: events, unlocked **space facts** (Research Lab), and a **quiz** that pays scrap. (Fact pop-ups are switched off for now: `SHOW_FACT_POPUPS` in ui.ts.)
- **Menu**: rename the station, co-op sharing, new game.
- If oxygen, water or food hit zero, the crew get hurt. Nobody dies in this version: they get knocked out and recover.
- The station keeps running while the app is closed (up to 8 hours of catch-up). While nobody is playing, rooms keep
  working but **nothing bad happens**: no meteorites, no raids, and crew stay healthy. After you come back there are
  3 calm minutes, and raids are always spotted 30 seconds before they board. In co-op, the station counts as
  attended while either player has the game open.
- The Command Deck has backup life support, so the station can never get stuck with everyone knocked out.

## Getting it on the phones
Every time new code lands on the `main` branch, GitHub builds the Android app by itself
(the **Actions** tab shows progress, about 5 to 10 minutes). The finished app appears on the
repository's **Releases** page as `Haven-1-build-N.apk`.

1. On the phone, open Chrome (the repository is public, so no sign-in is needed).
2. Open the repository's **Releases** page and tap the newest `.apk`.
3. Open the download and tap **Install** (allow "install unknown apps" for Chrome the first time).
4. New builds install over the old one, and the station is kept.

### Updating from inside the game
**Menu > Game updates > Download update** opens the newest build in the phone's browser; when it finishes,
tap **Open**, then **Update**. The Menu button turns red when an update is waiting. (From build 14 the game no longer
installs updates itself: Google Play Protect marks sideloaded apps with the "install apps" permission
(REQUEST_INSTALL_PACKAGES) as harmful. Don't add that permission back.)
The game reads the newest Release of the repository named in `src/updates/updater.ts` (`UPDATE_REPO`), which must be public.

## Co-op
Off until a free Firebase project is set up. Steps: [docs/FIREBASE-SETUP.md](docs/FIREBASE-SETUP.md).

## How the project is laid out
```
src/
  sim/              THE RULES. No graphics, no internet.
    missionEvents.ts  The decisions crews face on missions. A plain list that is safe to add to; the notes at the top explain how.
    missions.ts       Works out the odds and results of those decisions.
    content.ts        All the numbers: room costs, production rates, hazards, missions, names.  <- tweak the game here
    types.ts          The shape of a saved station.
    state.ts          New station, loading old saves, small helpers.
    tick.ts           What happens every second (production, breaches, escape pods, missions).
    actions.ts        Everything a player can do, and when it's allowed.
    sim.test.ts       Automatic checks (run with `npm test`).
  sync/             SAVING AND SHARING
    store.ts          The one place the current station lives. UI calls store.dispatch(action).
    cloud.ts          Firebase co-op (shared station by 6-letter code).
    firebaseConfig.ts Firebase settings go here.
  game/
    StationScene.ts   Draws the station with Phaser (rooms, crew, ship, stars, Earth). Touch, drag, pan, pinch zoom.
  updates/
    updater.ts        The in-game Update button (Android side: android/.../UpdaterPlugin.java).
  ui/
    ui.ts             Menus, buttons, pop-ups (plain HTML).
    style.css         Menu colours and layout.
  content/          EDITABLE TEXT (no coding needed)
    station-log.txt   Space facts. One per line: `tag | fact`.
    quiz.txt          Quiz questions. One per line: `question | right answer | wrong | wrong`.
android/            The Android app wrapper (Capacitor). Rarely needs changes.
.github/workflows/  The automatic APK build.
docs/               Setup guides and the Firestore security rules.
```

### Rules for anyone (or any AI) changing the code
1. The whole game is one plain data object (`StationState`). Keep it JSON-safe: no classes, Dates or `undefined`.
2. Game rules only go in `src/sim/`. Never use `Math.random()` there: use `rand()` from `rng.ts`, so both phones roll the same dice.
3. Player changes are **actions** (`actions.ts`). The UI never edits the state directly: it calls `store.dispatch(...)`.
4. New save fields need a default in `newStation()` and must load from old saves (`migrate()`).
5. Run `npm test` before pushing. Add a test for new rules.

## Working on the PC (optional)
Builds happen on GitHub, so this is only needed to try changes on the computer first.
1. Install Node.js 24 LTS from https://nodejs.org (Windows Installer, .msi).
2. In the project folder, open a terminal and run `npm install`, then `npm run dev`.
3. Open the address it prints (for example http://localhost:5173) in Chrome. Press F12 and the phone icon to see it phone-sized.

## Known limits of this prototype
- Art is drawn in code (`src/game/art.ts`), not real illustrations yet.
- In co-op, actions made while a phone is offline are not kept when it reconnects (the shared station wins).

## Ideas for next
Real art (Gemini-made backgrounds and icons, free asset packs), sound, pirates and aliens,
room upgrades with looks, crew levelling, the fuel-versus-cargo mission planner, Mason naming the station,
a second linked station, and landing on the radioactive Earth.
