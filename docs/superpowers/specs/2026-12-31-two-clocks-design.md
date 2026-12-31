# Two Clocks, Chapter 1: design

## Intent
A story mystery for two friends on two phones, free in the browser. One plays Iris in 1926, the other Maya in 2026, in the same house. What Iris changes, Maya sees at once. The audience is international, 13 and up.

The player asked for: a story with missions that solve the mystery, the best 3D graphics, and every detail realistic.

## Story: The Night Clara Vanished
In 1926 Clara disappears from Harrow House and every clock stops at 11:47. Her best friend Iris searches that night. In 2026 Maya inherits the house and hears a clock start ticking.

| Mission | Iris, 1926 | Maya, 2026 |
|---|---|---|
| 1. Wake the clock | Sets the stopped clock to the agreed time | Sets the same clock to the same time; the years connect |
| 2. Plant the seed | Plants it outside the window | Climbs the tree it became |
| 3. Join the letter | Has half of a torn letter | Has the other half; together they give the code to Clara's desk |
| 4. Hide the key | Hides it under a floorboard | Digs it up, rusted, and opens the locked door |

Ending: behind the door is a letter from 1926, addressed to Maya.

**Mission 2 in detail.** When the clocks strike, a packet falls out of the 1926 clock with an elm seed and a line from Clara. There are two windows and a flower bed under each. In the bed under the desk window the seed freezes, and 2026 shows a dead stick; it can be dug up and tried again, so nothing is lost by guessing. A page from the gardener's book in 2026 says that the chimney keeps the other bed warm. Planted there, the seed is a hundred-year-old elm in 2026. Maya climbs it and finds a toffee tin grown into the fork, with the lower half of a torn letter.

Each mission shows a goal, offers hints, and saves clues in a journal.

## Goals
- Real-time 3D that looks real: scanned materials and models, and lighting calculated by a path tracer.
- Runs on a mid-range phone, without an app.
- Two players through a link, or one player switching between the years.

## Non-goals for Chapter 1
Chat, accounts, payments, more than one room and its garden view.

## Anti-goals
A demo that looks good only in screenshots. A puzzle that needs luck. Text that cannot be translated.

## Approaches for the graphics
1. Painted scenes with moving layers. Runs anywhere, but the player wants true 3D. Rejected by the player.
2. **Real-time 3D with light baked in Blender (chosen).** Cycles calculates how light bounces around the room once, ahead of time, and the game shows the result. Realistic and cheap to draw. The cost: large objects cannot move without a second bake, so moving things (clock hands, key, drawer) are lit separately.
3. Real-time 3D with all light calculated while playing. Everything can move, but phones cannot run it at this quality.

## Decisions made by the builder
- three.js and Vite; its own folder, `two-clocks/`. Scene scripts in `two-clocks/art/`, so every model can be rebuilt.
- The garden is its own scene with light stored in the corners of the models. It is drawn first, into a picture, which the wet panes bend and an open window shows as it is. It is drawn only when a window is in view.
- Sound comes from places in the room: the fire, the clock, the open window. The stopped clock of 1926 is silent until Mission 1 is solved, while 2026 hears it faintly. Letters are read aloud and all words stay on screen, so the game can be played without sound. Sound loads after the pictures and can be switched off; the choice is remembered.
- Only CC0 or similarly free assets, listed in `CREDITS.md`.
- The same room geometry in both years, with different objects, wear and light.
- Milestone 1 is the room in both years with Mission 1 playable alone. The player judges the look before Missions 2 to 4, sound and online play are added.
- ElevenLabs credits are used only for sound and voices, and not before the look is agreed.
- Putting the game online needs the player's go-ahead.
