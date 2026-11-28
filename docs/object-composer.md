# Object Composer

The Object Composer draws a game object: a block of tiles, sprite layers on top
of it, or both, with animation frames. It writes the Amy data for you and sends
it into the project open in Studio.

Open it with **OBJECTS** beside the source editor, or **Graphics > Object
Composer**. It opens in its own tab. Keep the Studio tab open in the same
browser so the two can talk.

## Draw

1. Set the name, the size in tiles, and the number of sprite layers.
2. Under **Draw on**, choose **Tiles** or a sprite layer.
3. Draw with the mouse, a pen, or a finger. Pencil, Eraser, Fill, Pick and Move
   are also on the keys B, E, F, I and M. Ctrl+Z undoes, Ctrl+Y redoes.

Two hardware rules shape the drawing, and the editor applies them as you draw:

- A tile holds two colours in each 8-pixel row. When you paint a third colour
  on a row, it replaces whichever of the two is used by fewer pixels there. The
  blue lines on the canvas show where tiles begin.
- A sprite layer has one colour. Picking a colour while a sprite layer is
  selected recolours that layer in the current frame. Add layers when a part of
  the object needs more colours than its tiles allow.

**Move** drags the selected sprite layer; the arrow pad moves it one pixel at a
time. The dashed box is the layer's 16x16 area.

## Import a picture

**Import picture** turns a PNG, GIF or JPEG into the tiles of the current
frame. An empty object takes the picture's size, up to 8x8 tiles (64x64
pixels); a larger picture is scaled down. Each pixel becomes the nearest of the
15 colours, and transparent pixels stay transparent.

A tile row holds two colours, so some pixels cannot keep theirs. Those are moved
onto the sprite layers: each layer takes one colour and is placed where it
covers the most of the pixels that need it. Set **Sprite layers** before
importing; with none, the status line says how many pixels changed colour. This
is the usual way to show more colours on a ColecoVision character, done for you.

## Change the layer

The buttons under **Change the layer** act on the layer chosen under **Draw on**,
in the current frame:

- **Flip** mirrors it left to right or top to bottom.
- The arrows shift it one pixel, wrapping around. Shifting tiles sideways moves
  pixels between colour cells and can recolour them; shifting a sprite layer
  never does.
- **Copy** and **Paste** (Ctrl+C, Ctrl+V) carry a layer from one frame to
  another.
- **Clear** erases it.

## Animate

**Duplicate** copies the current frame so you can change only what moves.
**Play** previews the frames at the frame time shown. **Onion skin** shows the
previous frame faintly behind the current one, to judge movement. Tiles and sprite patterns
that are identical between frames are stored once in the ROM.

## Checks

The panel under **In the game** reports:

- how many of the object's sprites share a scanline (the TMS9918A shows four;
  the editor warns when the object alone passes that);
- how many tiles and sprite patterns the object needs and its ROM data size;
- a first tile or sprite pattern number that would run past the end of the table.

## Send to Studio

**Send to Studio** does two things in the open project:

- adds or replaces one block in the main Amy source, between
  `' >>> amy-tool object-composer:Name` and `' <<< amy-tool object-composer:Name`;
- saves the drawing as `objects/Name.amyobj.json` in the project files.

Sending again replaces the block; it never leaves a second copy. Edit the
drawing in the composer, not inside the block, because the block is rewritten.
**Open from Studio** loads a drawing back from the project. **Save file** and
**Open file** work without Studio.

The block holds the pattern data, the object declaration, and a loader:

```basic
sprites 16x16
LoadHeroGraphics
draw object Hero frame Pose at TileX,TileY using sprite 0
update sprites
```

`Frame` is a reserved word in Amy, so name the frame variable something else,
such as `Pose`. See **Game objects** in the Amy Language Reference for `draw
object` and `erase object`.

The loader copies tile patterns and colours to the first tile number and calls
`duplicate mode 2 patterns`, which suits `tile screen`. In a `mode 2 screen`
layout with independent thirds, upload the data yourself where you need it.

## Demo program

**Demo program** writes a complete Amy program around the object: it loads the
graphics, draws the object, and moves it with the joystick, stepping through
the frames. Paste it into a new project to see the object in a game at once.
The **Game starter** project template is this program with a ready-made hero.

## For tool authors: the tool bridge

`studio/core/toolBridge.js` is how a tool tab reaches Studio. It uses a
same-origin `BroadcastChannel`; nothing leaves the browser.

```js
import { createToolBridgeClient } from "../core/toolBridge.js";
const studio = createToolBridgeClient({ tool: "My Tool" });
await studio.hello();                        // project name, managed block ids
await studio.listFiles(".amyobj.json");      // project files by suffix
await studio.readFile("objects/Hero.amyobj.json");
await studio.apply({
  blocks: [{ id: "my-tool:Name", text: "data ..." }],
  files: [{ path: "folder/file.bin", base64: "..." }]
});
```

A block id is `tool-name:Identifier`. A request with a bad id or an unsafe file
path is refused as a whole and changes nothing. A new block is inserted after
the last managed block, or before the first `sub` or `function` when it is the
first one.
