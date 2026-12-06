# Lampwick Table in 2.5D: sketch notes

Branch `table3d` of this clone, cut from hearthside-kit 76442a0. Open `index.html?play=table`.

## What the table does now

- Pieces are the kit's own 3D figures (Kit.figure, Kit.motion, Kit.act), drawn inside the table's lit, fogged scene through a new inline mode of `Kit.look.view` (`kit/look-view.js`).
- A look is drafted from the sheet: `draftLook` in `games/table-figures.js` reads the name, colour and moves and returns a wardrobe recipe, a move-to-act map and its reasons. It stands where an LLM draft would go; the recipe shape is what an LLM would return.
- Moves act out: a roll labelled "Name: Move" makes the figure swing, shoot (arrow) or cast (orb or mend) at its mark. Harm makes the mark flinch; at 0 HP it falls.
- Figures walk the route `tabletop.walkRoute` finds, which honours walls and doors.
- Walls, windows, curtains and doors on cell edges are drawn as raised slabs. Doors swing when tapped. Walls between the camera and a piece sink (cutaway).
- Camera: pan, zoom (wheel, pinch, + and -), turn (Q, E, right-drag, twist), tilt (R, F, shift-drag), north reset, fit.
- The opening scene, The Hollow Keep, is an original Tiled map laid on the table by Hearthside's maps layer (`readTiledMap`, `laidOnTable`) through `tools/table3d-keep.mjs`.
- Settings, per screen (View menu or `?view=pieces:pawns,camera:fixed,cutaway:off,zoom:N,turn:N,tilt:N`): figures or pawns, free or fixed camera, cutaway on or off.

## Findings for the kit and Hearthside

1. Lampwick's 3D view never drew edge walls or doors that `kit/tabletop.js` already stores.
2. `routeFor` in `games/table.js` ignored edges; it now uses `tabletop.walkRoute`.
3. `Kit.look.view` could only render its own scene; the inline mode lets a game share one scene and post chain.
4. `Kit.act` keeps one global repertoire, and `define` throws on a repeated id.
5. Kit input is single-pointer; pinch, twist and wheel are handled in `games/table-camera.js`, which belongs in the kit.
6. `index.html` relies on its host for a charset and for `[hidden]`; opened on its own, glyphs garble and hidden menus show.

## Checks

`node tools/table3d-shots.mjs <plan.json> <out>` opens the page headless, plays scripted steps and saves screenshots. Pieces are found through `Kit.currentGame.debugState()`.

## Merge risk

The other session has 14 uncommitted files in hearthside-kit, including `board-camera.js` and `ui/board.js`. This branch does not touch those files, but expect overlap in camera behaviour when both land.
