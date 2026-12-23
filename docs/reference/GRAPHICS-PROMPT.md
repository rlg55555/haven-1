Pull the latest main from GitHub before you start. The gameplay just changed there: crew can be critically hurt and die, breaches and raids spread between rooms, and missions ask the player for decisions.

This job is about graphics only. Do not add rooms, items or features. Do not change anything in src/sim, the save format, the Android build or the updater. Most of the work is in src/game/StationScene.ts, src/game/art.ts and public/art/rooms.

Work in three parts and stop after each of the first two, as described at the end.

=== A. REAL 3D ROOMS (the most important part) ===

The problem now: each room is one flat picture with a fishbowl perspective painted into it, inside a thin drawn border that slides a little. Nothing is ever hidden, so it looks flat.

What I want: every room is a real box with depth, like a dollhouse with the front removed. As I pan, the side walls, floor and ceiling move a lot and hide each other. In a room at the right of the screen I see its right wall, and its left wall is hidden behind the frame. In a room at the left it is the opposite. In rooms above the middle of the screen I see the ceiling, and in rooms below it I see the floor.

There is a working demo of this. Run: git fetch origin claude/project-thread-kt96zf
Then look at docs/reference/room-depth/index.html and room-depth-example.png on that branch. To run it: npm run dev, then open /docs/reference/room-depth/index.html. Match its depth and movement, not its plain blocks, which are only placeholders. The Command Deck in the demo holds a real 3D model made with Blender (see section D).

How to build it:
1. Use Phaser 4.3's World3D (this.add.world3D). Read node_modules/phaser/skills/world3d/SKILL.md first. Use ONE World3D and ONE camera for the whole station. Never give each room its own vanishing point.
2. The front of every room sits at z = 0 and lines up exactly with today's 240 x 135 grid, so tapping, dragging and building still work. The room goes about 120 units back. Each room has a back wall, two side walls, a floor, a ceiling and a thin solid front frame about 5 units thick.
3. The 3D camera always looks straight ahead and never turns. It follows the 2D camera's position. Its distance is about 1.1 times the visible width of the station, and its field of view is set so that z = 0 matches the 2D camera exactly at every zoom level.
4. Put the main equipment in each room at different depths as separate pieces, so it slides against the back wall as I pan. In Part 1 use cut-out pictures standing on the floor, or simple shapes. In Part 2 you will try Blender models.
5. Merged rooms are one wide box with no walls inside. Lift shafts are open from top to bottom.
6. Crew, boarders, badges and warnings stay as 2D sprites drawn on top. Crew stand near the front of the room, about 14 units back. Place them with the same perspective so their boots stay on the floor. The frame must never cut off their feet.
7. Delete the old fake depth: computeRoomBox3D, the picture cropping and sliding in updateRooms3D, and the drawn wall panels in drawRoomAtmosphereOverlay.
8. World3D needs WebGL. If it is missing, show simple flat rooms so the game still runs.
9. It must stay smooth on a phone with 40 rooms. Share textures and shapes, and only move things that change.

=== B. NEW ROOM PICTURES: CRISP, CLEAN AND HIGH CONTRAST ===

The current room pictures cannot be reused as back walls, because the perspective is painted into them. Make new ones with your image tool.

10. Each room needs a back wall seen perfectly straight on: flat, no perspective, no painted floor, ceiling or side walls, no curved edges, no fisheye. It also needs a matching side wall, floor and ceiling texture. Plain textures drawn in code are fine for those three.
11. Style: crisp and clean. Sharp edges, large simple panels, clear shapes, few tiny details. No blur, haze or heavy glow. It is a serious survival story, so the hardware looks used and repaired, but not dirty all over. No text or logos in the pictures.
12. Resolution: the current pictures are 640 x 360 and look soft on a phone. Make the back walls at least 1280 x 720.
13. More contrast between rooms. Neighbouring rooms should look clearly different at a glance, even when zoomed out:
   - Bright rooms with light panels: Life Support (white and teal), Water Recycler (pale blue), Lab (pale grey and violet), Hydroponics (white and green), Quarters (warm cream), Workshop (light tan and orange).
   - Dark rooms: Command Deck (deep navy and cyan), Security Post (charcoal and red), Refinery (dark brown and orange), Salvage Bay (dark steel and amber), Storage (dark olive), Solar Array (dark bronze and yellow).
14. More contrast inside each room. The back wall is the lightest large surface, side walls are darker, the ceiling is darkest, and the floor is clearly different from the walls. Equipment stands out from the wall behind it. Each room has one accent color and visible bright lights.
15. Crew must stand out in every room, bright or dark. Give them a thin dark outline and a soft shadow under their boots.

=== C. CREW AND CLEANUP ===

16. Keep zero gravity, but make it look deliberate. Crew wear magnetic boots. In every working room they stand upright with both boots on the floor. Remove the ceiling, wall and handrail positions. Crew walk between rooms with slow, heavy steps and ride the lifts upright. They never fly. Only crew resting in the Command Deck drift: slowly, a few pixels up and down, tilted no more than 10 degrees, never sideways or upside down.
17. Give each person in a room their own spot. Two crew must never overlap, including during fights and repairs.
18. Make crew about 40% bigger. baseScale is 0.255 now, so aim for about 0.36. Keep the tap area matched to the new size.
19. Remove the yellow rails, blue foot pads and glowing boot clamps.
20. Hide crew names unless that person is tapped. Show the room name in small, plain text when zoomed in.
21. A crew member whose "critical" value is not null lies still on the floor with a slow red pulse, easy to spot when zoomed out. A crew member whose "treating" value is not null kneels beside that patient if they are in the same room, or otherwise stands still. Only read these values. Never change them.
22. The round recenter button must fit the whole station on screen, however wide it is. fitCamera currently stops zooming out at 0.35, which cuts off wide stations. Let pinch zoom go out equally far.

=== D. EQUIPMENT MADE IN BLENDER (Parts 2 and 3) ===

Blender runs without its window, from a script. You write the script, run it, look at the result and improve it. Do not install any Blender add-on or MCP server.

23. World3D has no model loader, but World3D.createGeometry() accepts plain lists of points, normals and colors. Three files on the reference branch, in docs/reference/blender, do this already: haven_export.py (helper parts and the exporter), example_console.py (an example) and example_console.json (its output). docs/reference/room-depth/index.html shows how to load it. Reuse that code.
24. Run it like this, using the version folder that is really on this PC:
   & "C:\Program Files\Blender Foundation\Blender <version>\blender.exe" --background --python tools/blender/<script>.py
25. Keep the scripts in tools/blender and the exported .json files in public/art/models. Everything must be rebuildable from the scripts.
26. Style: hard-edged, solid, believable hardware with small bevels. Large clear shapes first, then a few useful details such as vents, bolts, handles, pipes and small lamps. Use the colors from item 13. Screens and lamps use glow=True. Nothing toy-like.
27. Keep each model under 3,000 triangles and use one shared model for repeated objects. Add detail with shape and color, not with texture pictures.
28. Do not make people in Blender. Crew stay as they are.

=== DO NOT BREAK ===

- The red warning strips at the top (#crisis), the pop-ups below them, and the mission decision panel must stay readable and never cover each other.
- Dragging crew between rooms, tapping, building, panning and pinch zoom must work as they do now.
- Menu > Report a problem must still include the rooms in its screenshot.
- Phaser 4 is not Phaser 3. Check node_modules/phaser/skills/v3-to-v4-migration/SKILL.md before using an API from memory.

=== HOW TO WORK ===

Work on a branch, not main, until Part 3 is finished.

PART 1, THE ROOMS: Build the 3D room system with only three finished rooms: Command Deck, Life Support and Security Post. The other rooms can use plain colored panels for now. Take phone-size screenshots (412 x 915) with the camera to the left, in the middle and to the right of the same rooms, so I can see walls appear and disappear. Look at them yourself first and fix anything that is flat, blurry, cut off or overlapping. Show them to me, then STOP and wait for my OK.

PART 2, THE BLENDER TEST: First check that Blender is installed. If it is not, tell me and stop. Make the Command Deck's equipment in Blender: the main console with monitors, a captain's chair, and two or three wall or floor units. The example console is only a starting point, so make yours clearly better. Show me the Command Deck twice, with the Part 1 equipment and with the Blender equipment, in the same three camera positions. Then STOP and let me choose.

PART 3, THE REST: Finish every room using the kind of equipment I chose, and everything in section C. Take screenshots of a small station, a 12-room station, a raid and a critically hurt crew member, and check them yourself. Then run npm test and npm run build. Both must pass, and you must not edit or skip a test to get there. Merge to main as one update. Write the first line of the commit message for a player, because it appears in the game as "What's new". Tell me in plain English what changed.
