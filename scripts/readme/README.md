# How the pictures on the project page are made

Nothing here is part of the site. These scripts draw the artwork in `docs/media` from the
same archives the site reads, so a picture and the number beside it come from one place.

| Step | Script                                    | What it makes                                                                     |
| ---- | ----------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | `facts.mjs`                               | Every figure the page uses, worked out from the committed archives                |
| 2    | `swish.py`, `hoop.py`                     | The banner: how the ball and the net move, then the arena at night and a driveway |
| 3    | `court.py`                                | Thirty seasons as columns, 39 shots as arcs, the strip of floor, the rolling ball |
| 4    | `photograph.mjs`, `crops.py`              | Pictures of the live site for the cards and the preview                           |
| 5    | `pieces.py`                               | The floor and ball, cut small enough to carry inside a drawing                    |
| 6    | `overlays.mjs`, `compose.py`              | Lettering over the rendered frames, then the moving AVIF files                    |
| 7    | `dividers.mjs`, `panels.mjs`, `doors.mjs` | The animated SVG strips, panels, buttons and cards                                |

`kit.mjs` holds what the drawings share: colors, outlined lettering, scoreboard lamps and
the text description that every picture carries.

## Running it

```sh
npm ci && npm run build --workspace backend
npm install --prefix scripts/readme
node scripts/readme/facts.mjs .readme/facts
```

`hoop.py` and `court.py` need a Python with Blender’s `bpy` module and an NVIDIA card. At full
quality the banner takes about half an hour. The rest needs Node, Chrome, NumPy and Pillow.
Each script takes the working folder as its first argument and has its usage at the top.

## Rules the pictures follow

- **The data in a picture is read from the facts file.** A few quoted figures, such as a final score,
  are typed in and were checked against it. What is drawn for looks, such as how high an arc
  goes, is named as such on the page.
- **No fonts and no scripts.** GitHub shows an SVG as an image, so lettering is drawn as outlines
  and movement is CSS.
- **Nothing has to move.** With reduced motion switched on, the SVGs hold their last state and
  the films are replaced by stills.
- **The net answers to the ball.** `swish.py` works out knots, cords and friction, and run on its own it
  fails if the net moves before the ball touches it.
- **A picture that rests costs nothing.** Every SVG plays, holds its finished state and plays again after
  a longer and longer pause. The films are 30 frames a second, and a pause in one is a single frame.
- **Both themes.** The banner has a light and a dark version. Everything else brings its own
  background or reads on either.
