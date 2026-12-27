# Your first hour with Amy

You will write five small programs. The last one is a game: a ship you move with the joystick,
stars to catch, a score and a beep. Type each program, press **Run**, and change things to see what
happens. Nothing here can break the computer or the console.

Every program on this page is compiled by `tools/test-first-hour-tutorial.mjs`, and the last one is
played by the test, so what you read is what works.

When you make a mistake, Amy tells you the line, says what is wrong in plain words, and shows a
line that works. Read the **Did you mean** line: most of the time you can copy it.

## 1. Hello

```basic
text screen
print at 10,11, "HELLO WORLD"
screen on
```

Three lines, three ideas:

- `text screen` gets a screen ready for letters. It is 32 columns wide and 24 rows high.
- `print at 10,11, "HELLO WORLD"` writes at column 10, row 11. Columns count from 0 on the left,
  rows from 0 at the top. The column always comes first.
- `screen on` shows the picture. Until then the TV stays black, which hides the drawing while it
  is being made.

**Try it:** change the numbers. What happens at `print at 0,0`? Many TVs hide the very edge of
the picture, so keep words between columns 2 and 30. Amy reminds you if you forget.

## 2. A program that keeps going

```basic
u16 Count

text screen
print at 10,11, "COUNT"
screen on

Again:
  wait
  Count += 1
  print at 16,11, Count
  goto Again
```

- `u16 Count` makes a **variable**: a box with a name that holds a number. Variables are declared
  at the very top. `u8` holds 0 to 255, `u16` holds 0 to 65535.
- `Again:` names a place in the program. `goto Again` jumps back to it. That makes a **loop**.
- `wait` waits for the TV to finish drawing one picture. It draws 60 pictures a second, so this
  loop runs 60 times a second, and `Count` goes up by 60 every second.

Always put `wait` in a loop that draws. Without it the loop runs as fast as it can, the speed of
your game changes with every line you add, and the screen is redrawn in the middle of a picture.
Amy warns you when a drawing loop has no `wait`.

**Try it:** `Count += 10`. Then `wait 30 frames` instead of `wait`.

## 3. The joystick

```basic
u8 X = 15, Y = 11

text screen
screen on

Again:
  wait
  put char 32 at X,Y
  if joypad(1).left and X > 2 then X -= 1
  if joypad(1).right and X < 30 then X += 1
  if joypad(1).up and Y > 0 then Y -= 1
  if joypad(1).down and Y < 23 then Y += 1
  put char 65 at X,Y
  goto Again
```

- `joypad(1).left` is true while the first joystick is pushed left. There are also `.right`,
  `.up`, `.down` and `.fire`.
- `and X > 2` stops the letter at the edge. Without it, X would go below 0, and a `u8` that goes
  below 0 jumps to 255: the letter would leave the screen.
- `put char 65 at X,Y` puts one character on the screen by its number. 65 is the letter A, 32 is
  a space: the program rubs out the old A before it draws the new one.

**Try it:** change 65 to 42. Make it move two columns at a time.

## 4. A sprite

Letters move in jumps of 8 dots. A **sprite** is a small picture that can sit anywhere on the
screen and moves one dot at a time. You draw it with X and dots.

```basic
data Ship sprite16
  ".......XX......."
  ".......XX......."
  "......XXXX......"
  "......XXXX......"
  ".....XXXXXX....."
  ".....XX..XX....."
  "....XXX..XXX...."
  "....XXXXXXXX...."
  "...XXXXXXXXXX..."
  "..XXXXXXXXXXXX.."
  ".XXXX.XXXX.XXXX."
  "XXXX..XXXX..XXXX"
  "XX....XXXX....XX"
  "......XXXX......"
  ".....XX..XX....."
  "....XX....XX...."
end data

u8 X = 120, Y = 150

text screen
sprites 16x16
copy Ship to vram.spr_pat
set sprite count 1
print at 9,1, "MOVE THE SHIP"
screen on

Again:
  wait
  if joypad(1).left and X > 16 then X -= 2
  if joypad(1).right and X < 224 then X += 2
  set sprite 0 to Y,X,0,15
  update sprites
  goto Again
```

- `data Ship sprite16` ... `end data` is the picture: 16 rows of 16 dots.
- `sprites 16x16` says sprites are that size. `copy Ship to vram.spr_pat` gives the picture to the
  video chip. `set sprite count 1` says how many sprites the program uses.
- `set sprite 0 to Y,X,0,15` places sprite number 0. **Row first, then column**, then which
  picture (0, the first one), then the colour (15 is white).
- `update sprites` shows the sprites where you put them. Call it once per loop, after the
  `set sprite` lines.

A sprite position counts in dots: 0 to 255 across, 0 to 191 down.

**Try it:** change the colour. Redraw the ship. Let it move up and down too.

The console can show 32 sprites, but only 4 on the same row of the screen: a fifth one on that
row is not drawn.

## 5. A game: catch the stars

```basic
data Ship sprite16
  ".......XX......."
  ".......XX......."
  "......XXXX......"
  "......XXXX......"
  ".....XXXXXX....."
  ".....XX..XX....."
  "....XXX..XXX...."
  "....XXXXXXXX...."
  "...XXXXXXXXXX..."
  "..XXXXXXXXXXXX.."
  ".XXXX.XXXX.XXXX."
  "XXXX..XXXX..XXXX"
  "XX....XXXX....XX"
  "......XXXX......"
  ".....XX..XX....."
  "....XX....XX...."
end data

data Star sprite16
  "................"
  ".......XX......."
  ".......XX......."
  "......XXXX......"
  "......XXXX......"
  ".XXXXXXXXXXXXXX."
  "..XXXXXXXXXXXX.."
  "...XXXXXXXXXX..."
  "....XXXXXXXX...."
  "....XXXXXXXX...."
  "...XXXXXXXXXX..."
  "...XXXX..XXXX..."
  "..XXX......XXX.."
  "..X..........X.."
  "................"
  "................"
end data

u8 X = 120, Y = 150
u8 StarX = 60, StarY = 0
u16 Score

text screen
sprites 16x16
copy Ship to vram.spr_pat
copy Star to vram.spr_pat + 32
set sprite count 2
print at 2,0, "SCORE"
screen on

Again:
  wait
  if joypad(1).left and X > 16 then X -= 2
  if joypad(1).right and X < 224 then X += 2

  StarY += 2
  if StarY > 180 then
    StarY = 0
    StarX = random(16, 224)
  end if

  set sprite 0 to Y,X,0,15
  set sprite 1 to StarY,StarX,4,11
  update sprites

  if sprite 0 collides with sprite 1 box 14,14 goto Caught
  goto Again

Caught:
  Score += 10
  print at 8,0, Score
  beep hz 880
  StarY = 0
  StarX = random(16, 224)
  goto Again
```

What is new:

- `copy Star to vram.spr_pat + 32` puts a second picture after the first. A 16x16 picture takes
  32 numbers, and its picture number goes up by 4 each time: the ship is picture 0, the star is
  picture 4.
- `random(16, 224)` picks a number from 16 to 224, so each star falls somewhere new.
- `if sprite 0 collides with sprite 1 box 14,14 goto Caught` jumps to `Caught:` when the two
  sprites touch.
- `beep hz 880` plays a short note. `beep` alone works too; `beep hz 440 for 30 frames` plays a
  lower note for half a second. The game stops for the length of the beep, as games in BASIC
  books do.
- `print at 8,0, Score` shows the score. It only needs to be printed when it changes.

**Try it:** make the star fall faster as the score grows (`StarY += 3`). Count the stars that
get away and stop the game after three. Add a second star as sprite 2.

## Where to go next

| You want | Read |
|---|---|
| Every statement, with a beginner, game and machine form for each family | [Amy Language Reference](amy-language.md) |
| What a message from the compiler means | [Compiler messages](amy-diagnostics.md) |
| Music and sound effects that play while the game runs | [Sound and Music](amy-language.md#sound-and-music) |
| Coloured tiles and backgrounds | `tile screen`, `define chars`, `define colors` in the reference |
| What Amy adds to your program and what it costs | [What Amy does behind your back](amy-behind-your-back.md) |
