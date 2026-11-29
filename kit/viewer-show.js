/**
 * Kit viewer show: the screen that shows Kit.viewerView at work, each viewer sent only what it may see.
 *
 * Owns:  the `viewers` screen (open the page with `?play=viewers`): a small made-up cellar on a square board, drawn
 *        once for the referee with everything on it and once for the viewer chosen with a switch, from that
 *        viewer's view alone; beside each board the size of the bytes sent, their digest and the doors as each is
 *        sent them, and the lights (a hall lamp in sight, a lantern behind a curtain across the store room, a thin wall
 *        that stops sight); four buttons that change the cellar (move the hidden piece, move a seen piece, open or shut the
 *        door, and the referee's lock on the vault door, which a player is sent as shut either way) and say in
 *        words whether the viewer's bytes stayed equal; and the screen's own rule for which cells a viewer sees now
 *        (Kit.sight.fov from the pieces the viewer owns, walls and a shut door stopping sight). That rule is the
 *        screen's: a product writes its own and hands the model the result. Each viewer's owner names are the
 *        screen's own record of who plays what (`owns`), never taken from the viewer.
 *        The cellar is a made map (Kit.mapMake): its scene comes from Kit.mapMake.sceneOf, with the pieces added,
 *        and every board draws the ground Kit.mapMake.boardOf makes from a view (Kit.mapMake.mapOfView), so the
 *        screen keeps no table of terrain of its own.
 * Does not own: what a viewer is sent (kit/viewer-view.js), the map, its tiles and how a door looks on the ground
 *        (kit/map-make.js, kit/doors.js), the board (kit/ui/board.js) or sight (kit/sight.js).
 *
 * @layer screens
 * @needs core sight board-picture viewer-view map-make ui/core ui/scroll ui/button ui/board
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, signal, css, ScrollPane, Button, Board } = Kit.ui;
  const { LIGHT } = Kit.boardPicture;

  const BACKDROP_COLOR = 0x0b0d12;
  /**
   * The cellar, one text row a map row: a hall across the top, a door down into a store room, and a sealed room
   * behind the vault door (the gap in the fifth row at column 8).
   */
  const MAP_ROWS = [
    '##########',
    '#........#',
    '#........#',
    '#........#',
    '##.####.##',
    '#....#...#',
    '#....#...#',
    '#....#...#',
    '#....#...#',
    '##########',
  ];
  /** The map character of a wall tile (Kit.mapMake's 'wall'); every other cell is the blank map's floor. */
  const WALL_CHARACTER = '#';
  /**
   * A curtain hung across the store room, on the south side of these cells: a thin wall that stops sight and not a
   * step (Kit.mapMake's 'curtain'), so what lies behind it is hidden even with the door open.
   */
  const CURTAIN = { kind: 'curtain', side: 'south', y: 6, columns: [1, 2, 3, 4] };
  /**
   * The cellar's lights as Kit.light rows: a lamp in the hall, in everyone's sight, and a lantern behind the curtain,
   * in no player's. Each is named for the page.
   */
  const LIGHTS = [
    { id: 'hall-lamp', x: 1, y: 1, bright: 2, dim: 2, name: 'Hall lamp' },
    { id: 'store-lantern', x: 3, y: 8, bright: 1, dim: 1, name: 'Store lantern' },
  ];
  /** How far a piece sees, in cells: across the whole cellar, so only walls and the shut door hide anything. */
  const SIGHT_CELLS = 12;
  /**
   * The two viewers the switch offers. Each owns what its `owns` names (here only its own seat) and sees from the
   * pieces it owns. The screen holds this list; a viewer never sets its own.
   */
  const VIEWERS = [
    { id: 'ann', name: 'Ann', plays: 'Scout', owns: ['ann'] },
    { id: 'bo', name: 'Bo', plays: 'Guard', owns: ['bo'] },
  ];
  /** The referee is sent everything. */
  const REFEREE = { id: 'referee', seesAll: true };
  /**
   * The pieces as the cellar starts. Each player's piece carries a bar only its owner is sent (the kit's row sends
   * a piece's bar to its owner alone). The rat walks the hall in everyone's sight; the sentry walks the sealed room
   * in no one's.
   */
  const PIECES = [
    { id: 'scout', name: 'Scout', x: 2, y: 2, owner: 'ann', glyph: 'S', colour: '#7cc4f5', bar: 0.8, barLabel: '8/10' },
    { id: 'guard', name: 'Guard', x: 7, y: 2, owner: 'bo', glyph: 'G', colour: '#f1a65b', bar: 0.5, barLabel: '5/10' },
    { id: 'rat', name: 'Rat', x: 4, y: 1, owner: 'referee', glyph: 'r', colour: '#b9b2a6', states: ['foe'] },
    { id: 'sentry', name: 'Sentry', x: 6, y: 6, owner: 'referee', glyph: 'X', colour: '#d779b0', states: ['foe'] },
  ];
  /** The door a player may open, between the hall and the store room. */
  const CELLAR_DOOR_ID = 'cellar-door';
  /** The door only the referee locks and unlocks, between the hall and the sealed room. It is never opened. */
  const VAULT_DOOR_ID = 'vault-door';
  /**
   * The doors as Kit.doors rows: each fills its cell (no side) and starts shut. Nobody owns them, so under the kit's
   * row a player is sent a locked door as shut; only the referee is sent "locked".
   */
  const DOORS = [
    { id: CELLAR_DOOR_ID, x: 2, y: 4, side: null, state: 'shut', label: 'Cellar door' },
    { id: VAULT_DOOR_ID, x: 7, y: 4, side: null, state: 'shut', label: 'Vault door' },
  ];
  /** Where a button walks its piece: to the next cell of the list on each press, round and round. */
  const WALKS = {
    hidden: { pieceId: 'sentry', cells: [{ x: 7, y: 7 }, { x: 8, y: 6 }, { x: 7, y: 5 }, { x: 6, y: 6 }] },
    seen: { pieceId: 'rat', cells: [{ x: 5, y: 1 }, { x: 5, y: 3 }, { x: 3, y: 3 }, { x: 4, y: 1 }] },
  };
  /** How many of the places where two views differ the screen names before it says how many more there are. */
  const PATHS_SHOWN = 3;

  css(`
    .viewers-show { align-self: stretch; flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; pointer-events: auto; color: var(--ink); font-family: var(--body); }
    .viewers-inner { box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; width: 100%; max-width: 1240px; margin: 0 auto; padding: 4px 12px 24px; }
    .viewers-head { display: flex; flex-direction: column; gap: 8px; }
    .viewers-head h2 { margin: 0; font: 700 22px var(--display); }
    .viewers-head p { margin: 0; max-width: 72ch; color: var(--dim); font-size: 13px; line-height: 1.4; }
    .viewers-controls { display: flex; flex-wrap: wrap; gap: 8px 28px; }
    .viewers-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .viewers-row-label { flex-basis: 100%; font: 700 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .viewers-columns { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
    .viewers-part { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: var(--ui-pad); border-radius: var(--radius-lg); background: var(--panel); border: var(--border) solid var(--line); }
    .viewers-part h3 { margin: 0; font: 700 15px var(--display); }
    .viewers-part p { margin: 0; font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
    .viewers-board { height: 300px; border-radius: var(--radius); overflow: hidden; }
    .viewers-facts { margin: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 12px; font-size: 13px; }
    .viewers-facts dt { color: var(--dim); }
    .viewers-facts dd { margin: 0; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .viewers-digest { font-family: ui-monospace, Menlo, Consolas, monospace; }
    /* Two lines are kept for the verdict, so the board under it does not jump when the words grow to a second line. */
    .viewers-verdict { min-height: 2.8em; padding-left: 9px; border-left: 3px solid var(--line); }
    .viewers-verdict[data-verdict="equal"] { border-left-color: var(--ui-good); }
    .viewers-verdict[data-verdict="changed"] { border-left-color: var(--accent); }
    @media (min-width: 760px) {
      .viewers-inner { padding-inline: 20px; }
      .viewers-columns { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
      .viewers-board { height: min(42vh, 440px); }
    }
  `);

  // ---- the cellar and what changes it ------------------------------------------------------------------------------

  /**
   * The cellar as a made map: a blank map of floor, its walls painted, the curtain hung, and its doors and lights added.
   * @returns {Object} Kit.mapMake MapData
   */
  const cellarMap = () => {
    const columns = MAP_ROWS[0].length;
    const wallCells = MAP_ROWS.flatMap((row, y) => row.split('').flatMap((character, x) => (character === WALL_CHARACTER ? [{ x, y }] : [])));
    const walled = Kit.mapMake.painted(Kit.mapMake.blank(columns, MAP_ROWS.length), wallCells, 'wall');
    const curtained = CURTAIN.columns.reduce((map, x) => Kit.mapMake.wallSet(map, { x, y: CURTAIN.y, side: CURTAIN.side }, CURTAIN.kind), walled);
    const doored = DOORS.reduce((map, door) => Kit.mapMake.doorAdded(map, door), curtained);
    return LIGHTS.reduce((map, { name: _name, ...light }) => Kit.mapMake.lightAdded(map, light), doored);
  };

  /**
   * The cellar as it starts: the map as a scene (Kit.mapMake.sceneOf), with the pieces added.
   * @returns {Object} a Kit.viewerView Scene: board { w, h, tiles } and things { walls, doors, lights, regions, art, pieces }
   */
  const firstScene = () => {
    const scene = Kit.mapMake.sceneOf(cellarMap());
    return { board: scene.board, things: { ...scene.things, pieces: PIECES } };
  };

  /** A piece of a scene by id. */
  const pieceOf = (scene, pieceId) => scene.things.pieces.find((piece) => piece.id === pieceId);
  /** A cell as a person would say it. */
  const cellWords = (cell) => 'column ' + (cell.x + 1) + ', row ' + (cell.y + 1);

  /**
   * The scene with one piece moved to the next cell of its walk.
   * @param {Object} scene
   * @param {{pieceId: string, cells: Array<{x: number, y: number}>}} walk
   * @returns {Object} a new scene
   */
  const walked = (scene, walk) => {
    const piece = pieceOf(scene, walk.pieceId);
    // A piece not on its walk yet starts it at the first cell.
    const at = walk.cells.findIndex((cell) => cell.x === piece.x && cell.y === piece.y);
    const next = walk.cells[(at + 1) % walk.cells.length];
    const pieces = scene.things.pieces.map((candidate) => (candidate === piece ? { ...piece, x: next.x, y: next.y } : candidate));
    return { ...scene, things: { ...scene.things, pieces } };
  };

  /** A door of a scene by id. */
  const doorOf = (scene, doorId) => scene.things.doors.find((door) => door.id === doorId);
  /** The scene with one door moved to the state a function gives it. */
  const withDoorState = (scene, doorId, nextState) => ({ ...scene, things: { ...scene.things, doors: scene.things.doors.map((door) => (door.id === doorId ? { ...door, state: nextState(door.state) } : door)) } });
  /** The cellar door turned: shut it opens, open it shuts. */
  const cellarTurned = (scene) => withDoorState(scene, CELLAR_DOOR_ID, (state) => (state === 'open' ? 'shut' : 'open'));
  const isDoorOpen = (scene) => doorOf(scene, CELLAR_DOOR_ID).state === 'open';
  /** The vault door's lock turned by the referee: shut it locks, locked it unlocks (to shut). */
  const vaultTurned = (scene) => withDoorState(scene, VAULT_DOOR_ID, (state) => (state === 'locked' ? 'shut' : 'locked'));
  const isVaultLocked = (scene) => doorOf(scene, VAULT_DOOR_ID).state === 'locked';
  /** Where a walk's piece stands now, in words. */
  const walkWords = (scene, walk, where) => 'The ' + pieceOf(scene, walk.pieceId).name + ' moved to ' + cellWords(pieceOf(scene, walk.pieceId)) + ', ' + where + '.';

  /** The buttons: what each is called, what it does to the scene, and what the referee is told it did. */
  const CHANGES = [
    { id: 'hidden', label: () => 'Move the hidden piece', apply: (scene) => walked(scene, WALKS.hidden), words: (scene) => walkWords(scene, WALKS.hidden, 'inside the sealed room') },
    { id: 'seen', label: () => 'Move a seen piece', apply: (scene) => walked(scene, WALKS.seen), words: (scene) => walkWords(scene, WALKS.seen, 'in the hall') },
    { id: 'door', label: (scene) => (isDoorOpen(scene) ? 'Shut the door' : 'Open the door'), apply: cellarTurned, words: (scene) => (isDoorOpen(scene) ? 'The door to the store room is open.' : 'The door to the store room is shut.') },
    {
      id: 'lock',
      label: (scene) => (isVaultLocked(scene) ? 'Unlock the vault door' : 'Lock the vault door'),
      apply: vaultTurned,
      words: (scene) => (isVaultLocked(scene) ? 'The referee locked the vault door.' : 'The referee unlocked the vault door; it is shut.'),
    },
  ];

  // ---- what each viewer sees and is sent ---------------------------------------------------------------------------

  /**
   * Ground to draw and to look across, made from a view alone: Kit.mapMake.boardOf of the view as a map. A cell the
   * view holds no tile for is null, and the board draws nothing there; a door is drawn and blocks as the state it was
   * sent says.
   * @param {Object} view  from Kit.viewerView.of
   * @returns {Object} a Kit.grid whose cells hold Terrain or null, with its edges
   * @complexity O(cells + walls + doors)
   */
  const groundOfView = (view) => Kit.mapMake.boardOf(Kit.mapMake.mapOfView(view));

  /**
   * The screen's rule for what a viewer sees now: every cell in sight of a piece it owns, with walls, a shut door and
   * the thin walls on cell boundaries (the ground's edges: the curtain) stopping sight. A game that copies this hands
   * Kit.sight.fov the edges too, or its players see through thin walls.
   * @param {Object} scene
   * @param {{owns: string[]}} row  a row of VIEWERS
   * @param {Object} ground  the whole cellar's ground, from the referee's view (which holds every tile and door)
   * @returns {Uint8Array} 1 for each cell seen, index y * w + x
   * @complexity O(pieces owned x SIGHT_CELLS^2)
   */
  const seenBy = (scene, row, ground) => {
    const eyes = scene.things.pieces.filter((piece) => row.owns.includes(piece.owner));
    const blocks = (terrain) => !terrain || terrain.blocksSight;
    const nothingSeen = new Uint8Array(scene.board.w * scene.board.h);
    return eyes.reduce((mask, eye) => Kit.sight.fov(ground, eye.x, eye.y, { radius: SIGHT_CELLS, blocks, into: mask, edges: ground.edges }), nothingSeen);
  };

  /**
   * @typedef {Object} Sent   what one viewer was sent of the scene as it is now
   * @property {Object} view         from Kit.viewerView.of
   * @property {Uint8Array} bytes    what would go down the wire
   * @property {string} digest
   * @property {Object} memory       everything this viewer has been sent so far (Kit.viewerView.remembered)
   * @property {{view: Object, bytes: Uint8Array}|null} before  what it was sent before the last change
   */

  /**
   * What one viewer is sent of a scene, using the memory it was sent before.
   * @param {Object} scene
   * @param {{id: string, owns: string[]}} row  a row of VIEWERS
   * @param {Sent|null} earlier
   * @param {Object} ground  the whole cellar's ground, for sight
   * @returns {Sent}
   */
  const sentTo = (scene, row, earlier, ground) => {
    const memory = earlier ? earlier.memory : null;
    const view = Kit.viewerView.of(scene, { id: row.id, owns: row.owns, sees: seenBy(scene, row, ground) }, { memory });
    const bytes = Kit.viewerView.bytes(view);
    const before = earlier ? { view: earlier.view, bytes: earlier.bytes } : null;
    return { view, bytes, digest: Kit.viewerView.digest(bytes), memory: Kit.viewerView.remembered(memory, view), before };
  };

  /**
   * The screen's state after a change: the scene, what each viewer and the referee are sent, and the change in words.
   * @param {Object|null} previous  the state before, or null at the start
   * @param {Object} scene
   * @param {string} change
   * @returns {{scene: Object, change: string, sent: Object<string, Sent>, referee: {view: Object, bytes: Uint8Array, digest: string, ground: Object}}}
   */
  const stateAfter = (previous, scene, change) => {
    // The referee is sent every tile and every door as it is, so its view gives the whole cellar's ground.
    const refereeView = Kit.viewerView.of(scene, REFEREE);
    const ground = groundOfView(refereeView);
    const sent = Object.fromEntries(VIEWERS.map((row) => [row.id, sentTo(scene, row, previous ? previous.sent[row.id] : null, ground)]));
    const refereeBytes = Kit.viewerView.bytes(refereeView);
    return { scene, change, sent, referee: { view: refereeView, bytes: refereeBytes, digest: Kit.viewerView.digest(refereeBytes), ground } };
  };

  const isSameBytes = (first, second) => first.length === second.length && first.every((value, index) => value === second[index]);

  /**
   * What a viewer's board is handed, made from its view and nothing else: the ground it was sent, lit where it sees
   * now and dimmed where it only remembers, and its pieces, the remembered ones drawn as remembered.
   * @param {Object} view  from Kit.viewerView.of
   * @returns {{ground: Object, light: number[], pieces: Array<Object>}}
   * @complexity O(cells + things)
   */
  const drawnFromView = (view) => {
    const isSeen = (index) => view.board.seen[index] === 1;
    const levelOf = (tile, index) => {
      if (isSeen(index)) return LIGHT.lit;
      return tile === null ? LIGHT.dark : LIGHT.dimmed;
    };
    const recalled = view.lastSeen.pieces.map((piece) => ({ ...piece, states: [...(piece.states || []), 'remembered'] }));
    return {
      ground: groundOfView(view),
      light: view.board.tiles.map(levelOf),
      pieces: [...view.things.pieces, ...recalled],
    };
  };

  /**
   * What the referee's board is handed: the referee's view, with the cells the chosen viewer does not see now dimmed.
   * @param {{view: Object, ground: Object}} referee  the referee's view and the ground made from it
   * @param {Object} chosenView  the chosen viewer's view, for the cells it sees
   * @returns {{ground: Object, light: number[], pieces: Array<Object>}}
   */
  const drawnForReferee = (referee, chosenView) => ({
    ground: referee.ground,
    light: chosenView.board.seen.map((isSeen) => (isSeen === 1 ? LIGHT.lit : LIGHT.dimmed)),
    pieces: referee.view.things.pieces,
  });

  /** A list in words, naming at most PATHS_SHOWN and counting the rest. */
  const listWords = (items) => {
    const named = items.slice(0, PATHS_SHOWN).join(', ');
    const more = items.length - PATHS_SHOWN;
    return more > 0 ? named + ' and ' + more + ' more' : named;
  };

  /**
   * Whether a viewer's bytes stayed equal through the last change, in words.
   * @param {Sent} sent
   * @param {string} name  the viewer's name
   * @returns {{kind: 'first'|'equal'|'changed', words: string}}
   */
  const verdictOf = (sent, name) => {
    if (!sent.before) return { kind: 'first', words: 'Nothing has changed yet: press a button above.' };
    if (isSameBytes(sent.before.bytes, sent.bytes)) return { kind: 'equal', words: 'Equal: ' + name + ' was sent the same ' + sent.bytes.length + ' bytes as before the last change.' };
    const paths = Kit.viewerView.differences(sent.before.view, sent.view);
    return { kind: 'changed', words: 'Changed: what ' + name + ' is sent differs from before, at ' + listWords(paths) + '.' };
  };

  /** Each door of a list with the state it was sent, sorted by label, in words: "Cellar door: shut; Vault door: locked". */
  const doorWords = (doors) => doors.map((door) => (door.label || door.id) + ': ' + door.state).sort().join('; ') || 'none';
  /** The names of the lights in a list (by the screen's own names), sorted, in words. */
  const lightNames = (lights) => lights.map((light) => (LIGHTS.find((row) => row.id === light.id) || { name: light.id }).name).sort().join(', ') || 'none';
  /** The names of the pieces in a list, sorted, in words. */
  const pieceNames = (pieces) => pieces.map((piece) => piece.name).sort().join(', ') || 'none';
  const countSeen = (view) => view.board.seen.filter((isSeen) => isSeen === 1).length;

  // ---- the screen --------------------------------------------------------------------------------------------------

  /**
   * The state of the screen and everything that changes it.
   * @returns {{view: *}}
   */
  const createShow = () => {
    const state = signal(stateAfter(null, firstScene(), 'Nothing has changed yet.'));
    const chosenId = signal(VIEWERS[0].id);
    const chosenRow = () => VIEWERS.find((row) => row.id === chosenId.value);

    const press = (change) => {
      const scene = change.apply(state.value.scene);
      state.value = stateAfter(state.value, scene, change.words(scene));
    };

    /** A board in its box, handed plain data. */
    const BoardBox = ({ drawn, label }) => html`<div class="viewers-board">
      <${Board} label=${label} board=${drawn.ground} light=${drawn.light} pieces=${drawn.pieces} fitTo="board" />
    </div>`;

    const Controls = () => html`<div class="viewers-row" role="group" aria-label="Change the cellar">
      <span class="viewers-row-label">Change the cellar</span>
      ${CHANGES.map((change) => html`<${Button} onClick=${() => press(change)}>${change.label(state.value.scene)}<//>`)}
    </div>`;

    const Switch = () => html`<div class="viewers-row" role="group" aria-label="Whose view is shown">
      <span class="viewers-row-label">Whose view is shown</span>
      ${VIEWERS.map((row) => html`<${Button} pressed=${chosenId.value === row.id} onClick=${() => (chosenId.value = row.id)}>${row.name} (${row.plays})<//>`)}
    </div>`;

    const RefereePart = () => {
      const now = state.value;
      const chosen = chosenRow();
      const chosenView = now.sent[chosen.id].view;
      const hidden = Kit.viewerView.hiddenFrom(now.scene, { id: chosen.id, owns: chosen.owns, sees: chosenView.board.seen });
      const hiddenPieces = (hidden.things.pieces || []).join(', ') || 'none';
      return html`<section class="viewers-part" data-part="referee" aria-label="The referee's board">
        <h3>The referee's board: everything</h3>
        <p class="viewers-change" aria-live="polite">Last change: ${now.change}</p>
        <${BoardBox} drawn=${drawnForReferee(now.referee, chosenView)} label="The referee's board" />
        <p>Dimmed: the cells ${chosen.name} does not see now.</p>
        <dl class="viewers-facts">
          <dt>Bytes sent</dt><dd>${now.referee.bytes.length} bytes</dd>
          <dt>Digest</dt><dd class="viewers-digest">${now.referee.digest}</dd>
          <dt>Doors</dt><dd class="viewers-doors">${doorWords(now.referee.view.things.doors)}</dd>
          <dt>Lights</dt><dd class="viewers-lights">${lightNames(now.referee.view.things.lights)}</dd>
          <dt>Not sent to ${chosen.name}</dt><dd>pieces: ${hiddenPieces}; ${hidden.cells.length} cells as they are now</dd>
        </dl>
      </section>`;
    };

    const ViewerPart = () => {
      const chosen = chosenRow();
      const sent = state.value.sent[chosen.id];
      const verdict = verdictOf(sent, chosen.name);
      const boardName = chosen.name + "'s board";
      return html`<section class="viewers-part" data-part="viewer" aria-label=${boardName}>
        <h3>${boardName}: only what ${chosen.name} is sent</h3>
        <p class="viewers-verdict" data-verdict=${verdict.kind} aria-live="polite">${verdict.words}</p>
        <${BoardBox} key=${chosen.id} drawn=${drawnFromView(sent.view)} label=${boardName} />
        <dl class="viewers-facts">
          <dt>Bytes sent</dt><dd class="viewers-size">${sent.bytes.length} bytes</dd>
          <dt>Digest</dt><dd class="viewers-digest">${sent.digest}</dd>
          <dt>Cells seen now</dt><dd class="viewers-seen">${countSeen(sent.view)}</dd>
          <dt>Pieces sent</dt><dd>${pieceNames(sent.view.things.pieces)}</dd>
          <dt>Doors sent</dt><dd class="viewers-doors">${doorWords(sent.view.things.doors)}</dd>
          <dt>Lights sent</dt><dd class="viewers-lights">${lightNames(sent.view.things.lights)}</dd>
          <dt>Remembered</dt><dd>${pieceNames(sent.view.lastSeen.pieces)}</dd>
        </dl>
      </section>`;
    };

    const ShowView = () => html`<div class="viewers-show">
      <${ScrollPane} fill label="What each viewer is sent">
        <div class="viewers-inner">
          <header class="viewers-head">
            <h2>What each viewer is sent</h2>
            <p>One cellar, three people. The referee is sent everything. Each player is sent only what their own piece sees now, and what they saw before. When only something a player cannot see changes, the bytes that player is sent stay exactly the same.</p>
            <div class="viewers-controls">
              <${Controls} />
              <${Switch} />
            </div>
          </header>
          <div class="viewers-columns">
            <${RefereePart} />
            <${ViewerPart} />
          </div>
        </div>
      <//>
    </div>`;

    return { view: html`<${ShowView} />` };
  };

  Kit.register({
    id: 'viewers',
    kind: 'workbench',
    name: 'What each viewer is sent',
    tagline: 'One scene, and each viewer sent only what it may see: equal bytes when only hidden things change',
    hook: 'A referee and two players',
    color: 0x7cc4f5,
    order: 995,
    theme: { tokens: { '--accent': '#7cc4f5', '--accent-ink': '#06131d', '--panel': 'rgba(15, 19, 27, 0.9)', '--line': 'rgba(124, 196, 245, 0.22)', '--ink': '#e8eef5', '--dim': '#93a1b3', '--radius': '9px', '--radius-lg': '13px' } },
    create(ctx) {
      ctx.scene.background = ctx.make.color(BACKDROP_COLOR);
      const show = createShow();
      ctx.ui.mount(show.view);
      return { update: () => {} };
    },
  });
})();
