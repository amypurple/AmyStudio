# Assets and tools: one workspace

Amy Studio's tools each open in their own tab, but they all work on the project
that is open in Studio. Drawings and music go into the project with one button
and come back out the same way. The **Assets** tab in Studio shows everything
they have put there.

## The quickest start

**New > Game starter** creates a project that already compiles: a hero walks
with the joystick. The hero is an object, so:

1. Open the **Assets** tab. The hero is there, animated.
2. Choose **Edit**. The Object Composer opens with the hero loaded.
3. Redraw it, then **Send to Studio**.
4. Compile. The game shows your drawing.

## The Assets tab

**Objects** lists every drawing from the Object Composer with its size, frame
count and ROM bytes.

| Button | What it does |
|---|---|
| **Edit** | Opens that object in the Object Composer |
| **Use** | Inserts the lines that load and draw it, above the line the cursor is on |
| **Remove** | Asks once more, then deletes the object's data from the source and its file from the project |
| **New object** | Opens an empty Object Composer |

**Music and sounds** lists every song and sound effect from the OS7 Music
Tracker.

| Button | What it does |
|---|---|
| **Play** | Plays the song or effect as the console's sound chip would. Click again to stop |
| **Use** | Inserts `play sounds ...` or `play sound ...` above the cursor line |
| **Use** beside `set sound table` | Inserts the line that must run once before any sound |
| **Edit in tracker** | Opens the tracker with this project's music loaded |

**Use** indents the new lines like the line the cursor is on, so put the cursor
where the lines belong first, for example on `screen on`.

## Sending from a tool

Both tools have **Send to Studio**. It does two things in the open project:

- It writes one block in the main Amy source, between `' >>> amy-tool ...` and
  `' <<< amy-tool ...`. Sending again replaces that block. Do not edit inside
  it; change the drawing or the song in its tool.
- It saves the tool's own file in the project (`objects/Name.amyobj.json`,
  `music/tracker.os7.json`), which is what **Edit** opens later. These files
  travel with **Export Project**.

Keep the Studio tab open while you use a tool: the tabs talk to each other
inside the browser, and a tool that finds no Studio tab says so.

## What is not connected yet

- The `editors.json` graphics editors, the picture converter and the WAV and
  voice tools still use their own dialogs and do not appear in the Assets tab.
- The Assets tab lists the tracker's music for the console's own sound chip.
  Super Game Module AY sound is written in code (see the Super Game Module
  guide).

## Writing with autocomplete

Autocomplete opens as you type (Ctrl+Space forces it) and works from what the
line already says:

- **Any word finds the statement.** `spr col` lists the sprite collision
  statements; you do not need to remember that they start with `if`.
- **Your own names come first.** With an object called Hero in the project,
  typing `draw` offers `draw object Hero frame 0 at 8,8 using sprite 0`.
  Packed picture assets get their `decompress ... to vram...` line the same way.
- **The right kind of name for the place.** After `gosub` only subroutines,
  after `goto` only labels, after `draw object` only objects, after `copy` data
  blocks, after `to` the VRAM tables, after `vram.` and `joypad(1).` their
  members. Inside a formula only variables, constants and functions, never
  whole statements. Each name shows its kind and type.
- **Tab walks the blanks.** After a statement is inserted its first example
  value is selected; type over it and press Tab for the next one.

## Importing a WAV as game sound: which level setting

The WAV to game SFX import has a **Level** choice.

- **Off (default), for any recording.** The sound is normalized: its loudest
  passage plays at full volume and everything else keeps its distance from
  it. A single click louder than the sound itself (the pop when a recording
  starts or stops) no longer sets the level.
- **Emulator recording (keep volumes).** For a WAV recorded straight from
  GearColeco at its normal output level. Each note comes back at the volume
  it was played with, within one step, whether one, two or three voices play
  together. Use it to bring a sound from one game into another unchanged.
