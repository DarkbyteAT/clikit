/**
 * Kit grid view: a small drawing of any tiling (squares or hexagons) that a page hands rows to, and that reports
 * what the person pointed at and pressed.
 *
 * Owns:  `Kit.ui.GridView` (one inline SVG of the board: what each cell is, tinted sets of cells, a walk with a
 *        label on each step, closed outlines, markers, a heavier line every so many cells, a pointed cell and a keyboard
 *        cursor), and the tables a page
 *        restyles it by: `Kit.ui.GRID_TONES` (the kit's tones a tint, an outline or a marker may take, frozen:
 *        one grid's own tones are its tones prop, laid over it) and
 *        `Kit.ui.GRID_PATTERNS` (the marks that tell one kind of cell from another without colour).
 * Does not own: any game rule (what a cell is, what a step costs, which cells an area covers: the page hands those
 *        in as rows, from Kit.walk, Kit.area or its own sums), the grid's geometry (Kit.tiling), the sums of
 *        drawing (kit/ui/grid-logic.js, pure and tested by tools/test-grid.js), or the kit's full square board
 *        with pan, zoom, fog and pieces (Kit.ui.Board, kit/ui/board.js).
 *
 * Any prop may be a plain value or a signal. The cells are drawn once and kept: a change to tints, path, outlines,
 * markers or the cursor redraws only that layer (see "@complexity" on GridView).
 *
 * @layer presentation
 * @needs core ui/core ui/logic ui/scroll ui/grid-logic tiling
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, css, uid, useRef, useSignal, useEffect, ScrollPane } = Kit.ui;
  const { gridViewBox, gridViewBoxArea, gridCells, gridPolygon, gridPathPoints, gridOutlinePoints, gridCursorMoved, gridPointOf, gridCellUnder, gridIsOnBoard, gridPathParts, gridCellWords, gridMajorLines, gridToneStyle } = Kit.uiLogic;

  /** Room round the board inside the picture, in cells: enough that the cursor's thick outline on an edge cell is not cut off. */
  const GRID_MARGIN = 0.12;
  /**
   * The smallest a cell is drawn, in CSS pixels across. Below it the grid keeps this size and scrolls sideways in its
   * pane. 22 lets a board 12 cells wide fit a phone 320 pixels wide whole, and still leaves a step's label (four
   * tenths of a cell tall) about 9 pixels tall, the least that reads.
   */
  const GRID_LEAST_CELL_PX = 22;
  /** A marker on a cell is a disc this far across from its centre, in cells: inside a hexagon's flat sides with room for the edge. */
  const CELL_MARKER_RADIUS = 0.34;
  /** A marker at a point is a dot this far across from its centre, in cells: seen, but not hiding the corner it marks. */
  const POINT_MARKER_RADIUS = 0.13;
  /** How far below the middle a step's label sits, in cells, so the letters sit on the line through the centres. */
  const LABEL_DROP = 0.02;
  /** A space or the Enter key presses the cursor's cell. */
  const PRESS_KEYS = ['Enter', ' '];
  /** What a screen reader says the keys do when the page gives no words of its own (the keysHint prop). */
  const GRID_KEYS_HINT = 'Arrow keys move the cursor. Enter or Space presses the cell under it.';
  /**
   * Room round the board, in cells, kept by a grid that is handed outlines (the prop given, even empty). An outline
   * such as an area's true edge may reach past the cells; a shape that is cut reads as another shape, so it is shown
   * whole up to this far beyond the board, and only cut past that. The room is always kept, never grown as the shape
   * moves, so the picture does not change size under the person's hand. Half a cell holds a circle laid from a
   * corner near the board's middle on every tiling of Kit.tiling.KINDS.
   */
  const GRID_OUTLINE_ROOM = 0.5;
  /**
   * The least strength of a tinted cell, as a share of a fully covered one (0 to 1). A cell in a tint is always told
   * from a cell in none, however small its share; the share is read above this floor. A page may set
   * --ui-grid-tint-least instead.
   */
  const GRID_TINT_LEAST = 0.4;
  /**
   * What a press of the grid chooses, and so what is marked under the pointer and the keyboard cursor: 'cell' rings
   * the cell itself; 'point' marks the cursor at the centre of its cell and rings nothing, for a page whose press
   * means a place on the board (where an area starts) that it marks itself.
   */
  const GRID_CHOICES = ['cell', 'point'];
  /** The keyboard cursor on a grid that chooses points: a ring this far across from its cell's centre, in cells. */
  const CURSOR_POINT_RADIUS = 0.2;

  /**
   * The kit's tones a tint, an outline or a marker may take, each the CSS custom property it is drawn in: the
   * default of GridView's tones prop, and frozen, so no page changes it for every grid on the page. A page restyles a
   * tone by setting the property (its default is the kit token named in the style sheet below), or lays its own rows
   * over this table for one grid through the tones prop: a tone of its own, drawn in its property (in the accent until
   * the page sets it), or a kit tone drawn in another. A row may instead carry its own fill, for a colour no table
   * names (one for each player).
   * @type {Readonly<Object<string, string>>}
   */
  const GRID_TONES = Object.freeze({
    reach: '--ui-grid-reach',
    area: '--ui-grid-area',
    warn: '--ui-grid-warn',
    muted: '--ui-grid-muted',
  });

  /**
   * The marks drawn over a kind of cell so that it is told from another without colour. Each draws one tile of an
   * SVG pattern, in cells: its size and its shapes. 'none' draws nothing.
   * @type {Object<string, {size: number, draw: function(): *}|null>}
   */
  const GRID_PATTERNS = {
    none: null,
    dots: { size: 0.25, draw: () => html`<circle class="ui-grid-mark-fill" cx="0.125" cy="0.125" r="0.04" />` },
    hatch: { size: 0.2, draw: () => html`<path class="ui-grid-mark-line" d="M0 0 L0.2 0.2 M-0.1 0.1 L0.1 0.3 M0.1 -0.1 L0.3 0.1" />` },
    cross: { size: 0.25, draw: () => html`<path class="ui-grid-mark-line" d="M0.125 0 L0.125 0.25 M0 0.125 L0.25 0.125" />` },
    waves: { size: 0.3, draw: () => html`<path class="ui-grid-mark-line" d="M0 0.15 Q0.075 0.05 0.15 0.15 T0.3 0.15" />` },
  };

  /**
   * @typedef {{x: number, y: number}} Cell
   * @typedef {{x: number, y: number}} Point
   * @typedef {{by: string}} HowPointed   what the person used: 'mouse', 'touch', 'pen' or 'keyboard'
   */
  /**
   * @typedef {Object} CellKind   one row of kinds: what a cell is, in the page's words
   * @property {string} label       read out with the cell, as the page's word for it ("Rough ground")
   * @property {string} [fill]      a kit token name ("--panel") or a CSS colour
   * @property {string} [pattern]   a key of GRID_PATTERNS (default 'none'): the mark that tells it without colour
   */
  /**
   * @typedef {Object} Tint   a named set of cells drawn tinted
   * @property {string} id
   * @property {Array<{x: number, y: number, share?: number}>} cells   share 0 to 1: how strongly (default 1)
   * @property {string} [tone]  a key of the grid's tones (GRID_TONES and the tones prop; default 'area')
   * @property {string} [fill]  its own colour instead of a tone's: a token name ("--player-2") or a CSS colour, such
   *   as one colour for each player of a co-operative game
   * @property {string} label   what the set is, in words
   */
  /**
   * @typedef {Object} GridPath   a walk drawn as a line through the cells' centres: the shape the kit's full board takes
   * @property {Array<{x: number, y: number, isOverBudget?: boolean}>} cells   in order; Kit.walk.plan(...).steps may be handed as they are
   * @property {Array<{x: number, y: number, text: string, isOverBudget?: boolean}>} [labels]   Kit.walk.labels(...)
   */
  /**
   * @typedef {Object} Outline   a closed outline over the cells
   * @property {string} id
   * @property {Point[]} points   in cells (Kit.area.edge gives these)
   * @property {string} [tone]    a key of the grid's tones (default 'area')
   * @property {string} [fill]    its own colour instead of a tone's, as a tint's
   */
  /**
   * @typedef {Object} Marker   a thing on the grid
   * @property {string} id
   * @property {number} x
   * @property {number} y
   * @property {string} label      its name; the first letter is drawn on a cell marker
   * @property {string} [tone]     a key of the grid's tones; a marker without one is drawn in the accent
   * @property {string} [fill]     its own colour instead of a tone's, as a tint's
   * @property {string} [at]       'cell' (default): a disc on cell (x, y); 'point': a dot at the point (x, y)
   */

  /** @param {string} message @returns {never} */
  function fail(message) {
    throw new Error('Kit.ui.GridView: ' + message);
  }

  /** Whether a text is one of a table's own keys (and not a name every object has, such as "toString"). */
  const isKeyOf = (table, key) => typeof key === 'string' && Object.keys(table).includes(key);

  /** The tones the style sheet below has a rule for, as the kit ships them; a tone a page adds is drawn inline. */
  const TONES_IN_SHEET = Object.freeze(Object.keys(GRID_TONES));

  /**
   * @typedef {Object} ToneTable   the tones one grid draws with
   * @property {Object<string, string>} table   tone name to the token name it is drawn in
   * @property {ReadonlyArray<string>} inSheet   the kit's tones still drawn in the kit's own property, which the style sheet draws
   */
  /**
   * The tones one grid draws with: GRID_TONES with the page's rows (the tones prop) laid over it. A kit tone laid
   * over with another property is drawn inline in that one, as an added tone is.
   * @param {Object<string, string>|undefined} laid   the tones prop
   * @returns {ToneTable}
   * @throws when the prop is not a table, or a row's property is not a token name, naming the fix
   */
  const tonesOf = (laid) => {
    if (laid === undefined) return { table: GRID_TONES, inSheet: TONES_IN_SHEET };
    if (laid === null || typeof laid !== 'object' || Array.isArray(laid)) fail('tones is ' + JSON.stringify(laid) + '; fix: pass rows laid over Kit.ui.GRID_TONES, such as { ally: "--ui-grid-ally" }, or leave it out');
    Object.entries(laid).forEach(([tone, property]) => {
      const isToken = typeof property === 'string' && property.startsWith('--') && Kit.uiLogic.plainColourOf(property) !== null;
      if (!isToken) fail('tones has "' + tone + '" drawn in ' + JSON.stringify(property) + '; fix: a token name such as "--ui-grid-ally"');
    });
    const table = { ...GRID_TONES, ...laid };
    return { table, inSheet: TONES_IN_SHEET.filter((tone) => table[tone] === GRID_TONES[tone]) };
  };

  /**
   * A tone checked against the grid's tones.
   * @param {string|undefined} tone
   * @param {string} what  the row it came from, for the error
   * @param {ToneTable} tones
   * @returns {string|undefined}
   */
  const toneOf = (tone, what, tones) => {
    if (tone === undefined || isKeyOf(tones.table, tone)) return tone;
    return fail(what + ' has tone "' + tone + '"; fix: use one of ' + Object.keys(tones.table).join(', ') + ', or lay a row of your own over them with the tones prop');
  };
  /** The token an added tone is drawn in until the page sets that tone's property. */
  const TONE_UNTIL_SET = '--accent';
  /** The forms a fill may take, in words, for a fix. */
  const FILL_FIX = 'a token name such as "--panel", or a colour the browser reads written as "#" and 3, 4, 6 or 8 hex digits, a name such as "teal", or rgb() or hsl() of numbers';

  /**
   * A fill handed in, checked once for every row that has one (a kind, a tint, an outline or a marker): one of the
   * plain forms of Kit.uiLogic.plainColourOf, and, unless it is a token name, a colour this browser reads.
   * @param {*} fill
   * @param {string} what  the row it came from, for the error
   * @returns {string|null}  the CSS for it, or null with no fill
   * @throws when it is neither, naming the row and the forms
   */
  const fillCssOf = (fill, what) => {
    if (fill === undefined || fill === null || fill === '') return null;
    const css = Kit.uiLogic.plainColourOf(fill);
    const isToken = css !== null && fill.startsWith('--');
    if (css === null || (!isToken && !CSS.supports('color', css))) fail(what + ' has fill ' + JSON.stringify(fill) + '; fix: ' + FILL_FIX);
    return css;
  };

  /**
   * The style object that colours a tint, an outline or a marker, or undefined when the style sheet does: its own
   * fill (checked by fillCssOf), or a tone a page added. It sets one property, through the style object.
   * @param {{fill?: string, tone?: string}} row
   * @param {string} what  the row it came from, for the error
   * @param {ToneTable} tones
   * @returns {Object<string, string>|undefined}
   */
  const colourStyleOf = (row, what, tones) => {
    fillCssOf(row.fill, what);
    return gridToneStyle(row, tones.table, tones.inSheet, TONE_UNTIL_SET) || undefined;
  };

  /**
   * A kind's fill as CSS writes it, checked: a token name, or something the browser reads as a colour.
   * @param {string} kindName
   * @param {CellKind} kind
   * @returns {string|null}
   */
  const fillOfKind = (kindName, kind) => fillCssOf(kind.fill, 'the kind "' + kindName + '"');

  /**
   * The kind name of every cell, row by row, checked against the kinds table.
   * @param {Cell[]} cells
   * @param {function(Cell): string|undefined} kindOf
   * @param {Object<string, CellKind>} kinds
   * @returns {Array<string|null>}
   * @complexity O(cells) time and space
   */
  const kindNamesOf = (cells, kindOf, kinds) => {
    if (!kindOf) return cells.map(() => null);
    if (typeof kindOf !== 'function') fail('kindOf is not a function; fix: pass (cell) => the key of a row of kinds');
    return cells.map((cell) => {
      const kindName = kindOf(cell);
      if (isKeyOf(kinds || {}, kindName)) return kindName;
      return fail('kindOf gave "' + kindName + '" for the cell (' + cell.x + ', ' + cell.y + '), which kinds does not name; fix: add a row to kinds (it has ' + (Object.keys(kinds || {}).join(', ') || 'none') + ')');
    });
  };

  /**
   * Throws unless every row of the kinds table can be drawn.
   * @param {Object<string, CellKind>|undefined} kinds
   * @complexity O(kinds) time
   */
  const checkKinds = (kinds) =>
    Object.entries(kinds || {}).forEach(([kindName, kind]) => {
      if (!kind || typeof kind.label !== 'string') fail('the kind "' + kindName + '" has no label; fix: give it { label: "the page\'s word for it" }');
      if (kind.pattern !== undefined && !isKeyOf(GRID_PATTERNS, kind.pattern)) fail('the kind "' + kindName + '" has pattern "' + kind.pattern + '"; fix: use one of ' + Object.keys(GRID_PATTERNS).join(', '));
    });

  /**
   * The words a screen reader says for a cell when the page gives none: where it is, and what it is.
   * @param {function(Cell): string|undefined} kindOf
   * @param {Object<string, CellKind>|undefined} kinds
   * @returns {function(Cell): string}
   */
  const describedByDefault = (kindOf, kinds) => (cell) => {
    const kindName = kindOf ? kindOf(cell) : null;
    const kind = isKeyOf(kinds || {}, kindName) ? kinds[kindName] : null;
    return gridCellWords(cell) + (kind ? ', ' + kind.label : '');
  };

  /** The patterns a board's kinds use, drawn once as SVG pattern tiles named from the grid's own id. */
  const PatternDefs = ({ idBase, patternNames }) => html`<defs>
    ${patternNames.map((patternName) => {
      const pattern = GRID_PATTERNS[patternName];
      return html`<pattern key=${patternName} id=${idBase + '-' + patternName} patternUnits="userSpaceOnUse" width=${pattern.size} height=${pattern.size}>${pattern.draw()}</pattern>`;
    })}
  </defs>`;

  /**
   * Every cell of the board with its kind's fill, and the pattern marks over the kinds that have one.
   * @complexity O(cells) elements
   */
  const CellsLayer = ({ tiling, cells, kindNames, kinds, idBase }) => {
    const kindRows = kinds || {};
    const patternOf = (kindName) => (kindName && kindRows[kindName].pattern && kindRows[kindName].pattern !== 'none' ? kindRows[kindName].pattern : null);
    const patternNames = [...new Set(kindNames.map(patternOf).filter(Boolean))];
    const marked = cells.map((cell, index) => ({ cell, pattern: patternOf(kindNames[index]) })).filter((entry) => entry.pattern);
    const cellView = (cell, index) => {
      const kindName = kindNames[index];
      const fill = kindName ? fillOfKind(kindName, kindRows[kindName]) : null;
      return html`<polygon key=${index} class="ui-grid-cell" data-cell=${cell.x + ',' + cell.y} data-kind=${kindName || undefined} points=${gridPolygon(tiling, cell)} style=${fill ? { fill } : undefined} />`;
    };
    const markView = ({ cell, pattern }) => html`<polygon key=${'mark-' + cell.x + ',' + cell.y} class="ui-grid-mark" data-pattern=${pattern} points=${gridPolygon(tiling, cell)} fill=${'url(#' + idBase + '-' + pattern + ')'} />`;
    return html`<g class="ui-grid-cells">
      <${PatternDefs} idBase=${idBase} patternNames=${patternNames} />
      ${cells.map(cellView)}
      ${marked.map(markView)}
    </g>`;
  };

  /**
   * The heavier line every so many cells, over the cells and under everything else. Nothing on hexagons (see
   * Kit.uiLogic.gridMajorLines). @complexity O(columns + rows) elements
   */
  const MajorLinesLayer = ({ tiling, columns, rows, every }) => {
    const lines = gridMajorLines(tiling, columns, rows, every);
    if (!lines.length) return null;
    return html`<g class="ui-grid-majors" data-every=${every}>
      ${lines.map((line) => html`<line key=${line.id} class="ui-grid-major" data-line=${line.id} x1=${line.x1} y1=${line.y1} x2=${line.x2} y2=${line.y2} />`)}
    </g>`;
  };

  /** How strongly a tinted cell is drawn: its share, kept between 0 and 1. */
  const shareOf = (cell) => (typeof cell.share === 'number' && Number.isFinite(cell.share) ? Math.min(1, Math.max(0, cell.share)) : 1);

  /** The tinted sets of cells. @complexity O(cells in every tint) elements */
  const TintsLayer = ({ tiling, columns, rows, tints, tones }) => {
    const list = read(tints) || [];
    const tintView = (tint) => {
      // A tint with no tone is the area's, as an outline's is: with none at all it would draw nothing.
      const tone = toneOf(tint.tone || 'area', 'the tint "' + tint.id + '"', tones);
      return html`<g key=${tint.id} class="ui-grid-tint" data-tint=${tint.id} data-tone=${tone} style=${colourStyleOf({ fill: tint.fill, tone }, 'the tint "' + tint.id + '"', tones)}>
      <title>${tint.label}</title>
      ${tint.cells
        .filter((cell) => gridIsOnBoard(columns, rows, cell))
        .map((cell) => html`<polygon key=${cell.x + ',' + cell.y} data-cell=${cell.x + ',' + cell.y} points=${gridPolygon(tiling, cell)} style=${'--ui-grid-share: ' + shareOf(cell)} />`)}
    </g>`;
    };
    return html`<g class="ui-grid-tints">${list.map(tintView)}</g>`;
  };

  /** The closed outlines. @complexity O(points in every outline) */
  const OutlinesLayer = ({ outlines, tones }) => {
    const list = read(outlines) || [];
    const outlineView = (outline) => {
      const tone = toneOf(outline.tone || 'area', 'the outline "' + outline.id + '"', tones);
      return html`<polygon key=${outline.id} class="ui-grid-outline" data-outline=${outline.id} data-tone=${tone} style=${colourStyleOf({ fill: outline.fill, tone }, 'the outline "' + outline.id + '"', tones)} points=${gridOutlinePoints(outline.points)} />`;
    };
    return html`<g class="ui-grid-outlines">${list.map(outlineView)}</g>`;
  };

  /** The walk's line: solid while within the budget, dashed past it. @complexity O(cells + labels) */
  const PathLayer = ({ tiling, path }) => {
    const shown = read(path);
    if (!shown) return null;
    if (!Array.isArray(shown.cells)) fail('path has no cells; fix: pass { cells, labels } (a plan\'s steps may be the cells), the shape the kit\'s full board takes');
    if (shown.cells.length < 2) return null;
    const parts = gridPathParts(shown);
    return html`<g class="ui-grid-walk">
      ${parts.within.length > 1 ? html`<polyline class="ui-grid-path" points=${gridPathPoints(tiling, parts.within)} />` : null}
      ${parts.beyond.length > 1 ? html`<polyline class="ui-grid-path" data-over="" points=${gridPathPoints(tiling, parts.beyond)} />` : null}
    </g>`;
  };

  /** Each step's words, on its cell. Drawn as text, so the page's words are never read as markup. @complexity O(labels) */
  const LabelsLayer = ({ tiling, path }) => {
    const shown = read(path);
    const labels = (shown && shown.labels) || [];
    const labelView = (label, index) => {
      const centre = tiling.centre(label);
      return html`<text key=${index} class="ui-grid-label" data-cell=${label.x + ',' + label.y} data-over=${label.isOverBudget ? '' : undefined} x=${centre.x} y=${centre.y + LABEL_DROP}>${label.text}</text>`;
    };
    return html`<g class="ui-grid-labels">${labels.map(labelView)}</g>`;
  };

  /** The first letter of a name, for a marker's disc (a letter made of two code units stays whole). */
  const initialOf = (name) => (Array.from(String(name || ''))[0] || '').toUpperCase();

  /** The markers: a disc with a letter on a cell, or a dot at a point. @complexity O(markers) */
  const MarkersLayer = ({ tiling, markers, tones }) => {
    const list = read(markers) || [];
    const markerView = (marker) => {
      const tone = toneOf(marker.tone, 'the marker "' + marker.id + '"', tones);
      const colour = colourStyleOf({ fill: marker.fill, tone }, 'the marker "' + marker.id + '"', tones);
      if (marker.at === 'point') {
        return html`<circle key=${marker.id} class="ui-grid-marker" data-marker=${marker.id} data-at="point" data-tone=${tone} style=${colour} cx=${marker.x} cy=${marker.y} r=${POINT_MARKER_RADIUS}><title>${marker.label}</title></circle>`;
      }
      const centre = tiling.centre(marker);
      return html`<g key=${marker.id} class="ui-grid-marker" data-marker=${marker.id} data-at="cell" data-cell=${marker.x + ',' + marker.y} data-tone=${tone} style=${colour}>
        <title>${marker.label}</title>
        <circle cx=${centre.x} cy=${centre.y} r=${CELL_MARKER_RADIUS} />
        <text x=${centre.x} y=${centre.y + LABEL_DROP}>${initialOf(marker.label)}</text>
      </g>`;
    };
    return html`<g class="ui-grid-markers">${list.map(markerView)}</g>`;
  };

  /**
   * An outline on one cell (the cell the mouse is over, or the keyboard cursor), kept in view when the grid scrolls.
   * At 'point' it is a small ring at the cell's centre instead, so no cell looks chosen.
   */
  const CellRing = ({ tiling, columns, rows, cell, className, keepsInView, at }) => {
    const here = read(cell);
    const ring = useRef(null);
    const key = here ? here.x + ',' + here.y : '';
    useEffect(() => {
      // Only a grid wider than its pane scrolls; "nearest" then moves it no more than it must, and never smoothly, so reduced motion is kept.
      if (keepsInView && ring.current && ring.current.scrollIntoView) ring.current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [key]);
    if (!here || !gridIsOnBoard(columns, rows, here)) return null;
    if (at === 'point') {
      const centre = tiling.centre(here);
      return html`<circle ref=${ring} class=${className} data-cell=${key} data-at="point" cx=${centre.x} cy=${centre.y} r=${CURSOR_POINT_RADIUS} />`;
    }
    return html`<polygon ref=${ring} class=${className} data-cell=${key} data-at="cell" points=${gridPolygon(tiling, here)} />`;
  };

  /** The polite line a screen reader reads when the cursor moves. */
  const SaidLine = ({ cursor, describe }) => {
    const here = read(cursor);
    return html`<p class="ui-visually-hidden ui-grid-said" aria-live="polite">${here ? describe(here) : ''}</p>`;
  };

  /** The same cell, by column and row. */
  const isSameCell = (first, second) => Boolean(first && second && first.x === second.x && first.y === second.y);

  /**
   * Keeps one element while a key stays the same, so a parent's new render hands Preact the very element it drew
   * last time, and Preact skips it: the cells are neither compared again nor rebuilt.
   * @param {string} key
   * @param {function(): *} make
   * @returns {*}
   */
  const useKeptElement = (key, make) => {
    const kept = useRef({ key: null, element: null });
    if (kept.current.key !== key) kept.current = { key, element: make() };
    return kept.current.element;
  };

  /**
   * A drawing of any tiling, square or hexagon: the cells the page names, with tints, a walk, outlines and markers
   * over them. It knows no game: it draws the rows it is handed and reports what the person did.
   *
   * Input: a click or a tap on a cell reports `onCellPressed` (and `onPointPressed` with the point in cells); moving a
   * mouse over cells reports `onCellPointed` with each new cell, and null when it leaves. On touch, a press reports
   * `onCellPointed` when the finger lands and `onCellPressed` when the same press lifts on the same cell, so a page
   * can plan on a first tap and act on a second, or act at once: that choice is the page's. The second argument of
   * every report, { by }, says what the person used ('mouse', 'touch', 'pen' or 'keyboard'). The grid is one focus
   * stop: arrow keys, Home and End report `onCursorMoved` (Kit.uiLogic.gridCursorMoved is the rule), Enter or Space
   * presses the cursor's cell, and the cursor cell's description is read out politely. The page holds the cursor.
   * Nothing in the grid moves on its own, so reduced motion needs no change.
   *
   * Size: the picture is as wide as its box and never wider, its height set by the board's shape. When cells would
   * be narrower than GRID_LEAST_CELL_PX, it keeps that width and scrolls sideways in a Kit.ui.ScrollPane. A grid
   * handed outlines keeps GRID_OUTLINE_ROOM round the board, so an outline that leaves the board is shown whole
   * within that room and cut only beyond it.
   *
   * What a press chooses (chooses): on 'cell', the default, the pointed cell and the cursor's cell are ringed; on
   * 'point', nothing is ringed under the pointer and the cursor is a small ring at its cell's centre, because the page
   * marks the place a press chose (with a marker at a point).
   * @param {Object} props
   * @param {Object} props.tiling                a Kit.tiling
   * @param {number} props.columns
   * @param {number} props.rows
   * @param {string} props.label                 the name of the whole grid, said by a screen reader
   * @param {function(Cell): string} [props.kindOf]   the key of a row of kinds for each cell
   * @param {Object<string, CellKind>} [props.kinds]
   * @param {Tint[]} [props.tints]
   * @param {GridPath|null} [props.path]
   * @param {Outline[]} [props.outlines]
   * @param {Marker[]} [props.markers]
   * @param {Cell|null} [props.cursor]           the keyboard cursor, held by the page
   * @param {function(Cell): void} [props.onCursorMoved]
   * @param {function(Cell, HowPointed): void} [props.onCellPressed]
   * @param {function(Cell|null, HowPointed): void} [props.onCellPointed]
   * @param {function(Point, HowPointed): void} [props.onPointPressed]
   * @param {function(Point|null, HowPointed): void} [props.onPointPointed]
   * @param {function(Cell): string} [props.describeCell]   what a screen reader says for a cell; default its row, column and kind
   * @param {string} [props.chooses]           'cell' (default) or 'point': whether a press means the cell or a place on the board
   * @param {Object<string, string>} [props.tones]   rows laid over Kit.ui.GRID_TONES for this grid alone: a tone of the
   *   page's own (`{ ally: '--ui-grid-ally' }`), or a kit tone drawn in another property; each a token name
   * @param {string} [props.keysHint]          what a screen reader says the keys do, in the game's words; default
   *   GRID_KEYS_HINT, the kit's words
   * @param {number} [props.gridMajorEvery]    a heavier line every this many cells, counted from the first column and
   *   row, in --ui-grid-edge-major (the ordinary line stays --ui-grid-edge); 0 or left out: none. The kit's full board
   *   takes the same option by the same name, and both ask Kit.tiling.heavierLines which lines. On hexagons it is
   *   taken and draws nothing extra, because no straight line runs between their rows or down their columns: a
   *   heavier line there would zigzag round cells, which is an outline, not a grid line. A page may so pass the same
   *   option on every grid.
   * @param {string} [props.class]
   * @returns {*} a template
   * @throws when the tiling, the size or the label is missing, a cell's kind has no row, or a tone, a pattern or a fill is not one it can draw, naming the fix
   * @complexity what a change of each prop costs. tiling, columns, rows, kinds or a cell's kind: every cell is drawn
   *   again, O(cells). Every new render of the grid also asks kindOf for each cell, to see whether one changed:
   *   O(cells) time and no drawing. tints: O(cells in the tints). path: O(cells + labels). outlines: O(points).
   *   markers: O(markers). cursor: O(1) and one describeCell. chooses: O(1). keysHint: O(1). tones: O(rows of tones) and the tints, outlines and markers drawn again. gridMajorEvery: O(columns + rows). None of
   *   these draws the cells again.
   * @example
   * html`<${GridView} label="The yard" tiling=${Kit.tiling.hex()} columns=${12} rows=${9}
   *   kindOf=${(cell) => ground[cell.y][cell.x]} kinds=${{ open: { label: 'Open ground' }, wall: { label: 'Wall', fill: '--line', pattern: 'hatch' } }}
   *   path=${plan && { cells: plan.steps, labels: Kit.walk.labels(plan) }} onCellPressed=${walkTo} />`
   */
  const GridView = (props) => {
    const { tints, path, outlines, markers, cursor, describeCell, class: className } = props;
    const { onCursorMoved, onCellPressed, onCellPointed, onPointPressed, onPointPointed } = props;
    const tiling = read(props.tiling);
    const columns = read(props.columns);
    const rows = read(props.rows);
    const kindOf = read(props.kindOf);
    const kinds = read(props.kinds);
    const name = read(props.label);
    if (typeof name !== 'string' || !name) fail('label is missing; fix: pass label="..." (the name a screen reader says for the grid)');
    const chooses = read(props.chooses) === undefined ? GRID_CHOICES[0] : read(props.chooses);
    if (!GRID_CHOICES.includes(chooses)) fail('chooses is "' + chooses + '"; fix: use one of ' + GRID_CHOICES.join(', '));
    const margin = props.outlines === undefined ? GRID_MARGIN : GRID_OUTLINE_ROOM;
    const majorEvery = read(props.gridMajorEvery) === undefined ? 0 : read(props.gridMajorEvery);
    if (!Number.isInteger(majorEvery) || majorEvery < 0) fail('gridMajorEvery is ' + JSON.stringify(majorEvery) + '; fix: pass a whole number of cells, 0 or more (0 or left out for no heavier line)');
    const keysHint = read(props.keysHint) === undefined ? GRID_KEYS_HINT : read(props.keysHint);
    if (typeof keysHint !== 'string' || !keysHint.trim()) fail('keysHint is ' + JSON.stringify(keysHint) + '; fix: pass the words a screen reader says the keys do, or leave it out for the kit\'s');
    const area = gridViewBoxArea(tiling, columns, rows, margin);
    const tones = tonesOf(read(props.tones));
    checkKinds(kinds);

    const ids = useRef(null);
    if (!ids.current) ids.current = { patterns: uid('ui-grid'), hint: uid('ui-grid-hint') };
    const picture = useRef(null);
    const pointed = useSignal(null);
    const lastPointedKey = useRef(null);
    const press = useRef(null);

    const cells = gridCells(columns, rows);
    const kindNames = kindNamesOf(cells, kindOf, kinds);
    const cellsKey = [tiling.id, columns, rows, JSON.stringify(kinds || {}), kindNames.join('|')].join('#');
    const cellsElement = useKeptElement(cellsKey, () => html`<${CellsLayer} tiling=${tiling} cells=${cells} kindNames=${kindNames} kinds=${kinds} idBase=${ids.current.patterns} />`);
    const describe = describeCell || describedByDefault(kindOf, kinds);

    const pointOf = (event) => (picture.current ? gridPointOf(picture.current.getBoundingClientRect(), area, event.clientX, event.clientY) : null);
    const howOf = (event) => ({ by: event.pointerType || 'mouse' });

    /** Tells the page of a newly pointed cell. A finger landing is always told, so that every press begins with it. */
    const tellPointed = (cell, how, isNewPress) => {
      const key = cell ? Kit.tiling.keyOf(cell) : null;
      if (key === lastPointedKey.current && !isNewPress) return;
      lastPointedKey.current = key;
      if (how.by !== 'touch') pointed.value = cell;
      if (onCellPointed) onCellPointed(cell, how);
    };

    const onPointerMove = (event) => {
      const how = howOf(event);
      // A finger only points while it is down; a mouse points whenever it moves.
      if (how.by === 'touch' && !press.current) return;
      const point = pointOf(event);
      tellPointed(gridCellUnder(tiling, columns, rows, point), how, false);
      if (onPointPointed) onPointPointed(point, how);
    };

    const onPointerDown = (event) => {
      const how = howOf(event);
      const point = pointOf(event);
      const cell = gridCellUnder(tiling, columns, rows, point);
      press.current = { pointerId: event.pointerId, cell };
      if (how.by !== 'touch') return;
      tellPointed(cell, how, true);
      if (onPointPointed) onPointPointed(point, how);
    };

    const onPointerUp = (event) => {
      const started = press.current;
      press.current = null;
      if (!started || started.pointerId !== event.pointerId) return;
      const point = pointOf(event);
      const cell = gridCellUnder(tiling, columns, rows, point);
      // A press that slid onto another cell, or off the board, is not a press of either.
      if (!cell || !isSameCell(cell, started.cell)) return;
      const how = howOf(event);
      if (onCellPressed) onCellPressed(cell, how);
      if (onPointPressed) onPointPressed(point, how);
    };

    const onPointerCancel = () => {
      press.current = null;
    };

    const onPointerLeave = (event) => {
      const how = howOf(event);
      if (how.by === 'touch') return;
      tellPointed(null, how, false);
      if (onPointPointed) onPointPointed(null, how);
    };

    const onKeyDown = (event) => {
      const here = read(cursor);
      if (PRESS_KEYS.includes(event.key)) {
        if (!here) return;
        event.preventDefault();
        event.stopPropagation();
        const how = { by: 'keyboard' };
        if (onCellPressed) onCellPressed({ x: here.x, y: here.y }, how);
        if (onPointPressed) onPointPressed(tiling.centre(here), how);
        return;
      }
      const next = gridCursorMoved(tiling, columns, rows, here || null, event.key);
      if (!next) return;
      // The key is the grid's: the page must not scroll, and a game listening on the window must not move.
      event.preventDefault();
      event.stopPropagation();
      if (!isSameCell(next, here) && onCursorMoved) onCursorMoved(next);
    };

    const onKeyUp = (event) => {
      if (PRESS_KEYS.includes(event.key) || gridCursorMoved(tiling, columns, rows, null, event.key)) event.stopPropagation();
    };

    const leastWidth = 'min-width: ' + Math.ceil(area.width * GRID_LEAST_CELL_PX) + 'px';
    return html`<div class=${['ui-grid', className].filter(Boolean).join(' ')} data-tiling=${tiling.id}>
      <${ScrollPane} axis="x" class="ui-grid-pane">
        <svg
          ref=${picture}
          class="ui-grid-board"
          viewBox=${gridViewBox(tiling, columns, rows, margin)}
          style=${leastWidth}
          tabindex="0"
          role="application"
          aria-label=${name}
          aria-describedby=${ids.current.hint}
          onPointerMove=${onPointerMove}
          onPointerDown=${onPointerDown}
          onPointerUp=${onPointerUp}
          onPointerCancel=${onPointerCancel}
          onPointerLeave=${onPointerLeave}
          onKeyDown=${onKeyDown}
          onKeyUp=${onKeyUp}
        >
          <g aria-hidden="true">
            ${cellsElement}
            <${MajorLinesLayer} tiling=${tiling} columns=${columns} rows=${rows} every=${majorEvery} />
            <${TintsLayer} tiling=${tiling} columns=${columns} rows=${rows} tints=${tints} tones=${tones} />
            <${OutlinesLayer} outlines=${outlines} tones=${tones} />
            <${PathLayer} tiling=${tiling} path=${path} />
            <${MarkersLayer} tiling=${tiling} markers=${markers} tones=${tones} />
            <${LabelsLayer} tiling=${tiling} path=${path} />
            ${chooses === 'cell' ? html`<${CellRing} tiling=${tiling} columns=${columns} rows=${rows} cell=${pointed} className="ui-grid-pointed" keepsInView=${false} at="cell" />` : null}
            <${CellRing} tiling=${tiling} columns=${columns} rows=${rows} cell=${cursor} className="ui-grid-cursor" keepsInView=${true} at=${chooses} />
          </g>
        </svg>
      <//>
      <p id=${ids.current.hint} class="ui-visually-hidden">${keysHint}</p>
      <${SaidLine} cursor=${cursor} describe=${describe} />
    </div>`;
  };

  css(`
    .ui-grid { position: relative; display: block; width: 100%; min-width: 0; color: var(--ink); }
    .ui-grid-pane { width: 100%; }
    .ui-grid-board { display: block; width: 100%; height: auto; touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; }
    .ui-grid-board:focus { outline: none; }
    .ui-grid-board:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .ui-grid-board g, .ui-grid-board text { pointer-events: none; }
    .ui-grid-cell { fill: var(--panel); stroke: var(--ui-grid-edge, var(--line)); stroke-width: 1px; vector-effect: non-scaling-stroke; }
    .ui-grid-mark { pointer-events: none; }
    .ui-grid-major { stroke: var(--ui-grid-edge-major, color-mix(in srgb, var(--ui-grid-edge, var(--line)) 35%, var(--ink))); stroke-width: 2px; vector-effect: non-scaling-stroke; stroke-linecap: square; }
    .ui-grid-mark-fill { fill: var(--ui-grid-mark, var(--ink)); fill-opacity: 0.4; }
    .ui-grid-mark-line { fill: none; stroke: var(--ui-grid-mark, var(--ink)); stroke-opacity: 0.4; stroke-width: 0.035px; }
    .ui-grid-tint polygon { fill: var(--ui-grid-tone); fill-opacity: calc(var(--ui-grid-tint-strength, 0.45) * (var(--ui-grid-tint-least, ${GRID_TINT_LEAST}) + (1 - var(--ui-grid-tint-least, ${GRID_TINT_LEAST})) * var(--ui-grid-share, 1))); }
    .ui-grid-outline { fill: none; stroke: var(--ui-grid-tone); stroke-width: 2.5px; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
    .ui-grid [data-tone="reach"] { --ui-grid-tone: var(--ui-grid-reach, var(--ui-good)); }
    .ui-grid [data-tone="area"] { --ui-grid-tone: var(--ui-grid-area, var(--accent)); }
    .ui-grid [data-tone="warn"] { --ui-grid-tone: var(--ui-grid-warn, var(--hot)); }
    .ui-grid [data-tone="muted"] { --ui-grid-tone: var(--ui-grid-muted, var(--dim)); }
    .ui-grid-path { fill: none; stroke: var(--ui-grid-path, var(--ink)); stroke-width: 3px; vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
    .ui-grid-path[data-over] { stroke: var(--ui-grid-over, var(--hot)); stroke-dasharray: 7 6; }
    .ui-grid-label { font: 700 0.4px var(--display); text-anchor: middle; dominant-baseline: central; fill: var(--ink); paint-order: stroke; stroke: var(--ui-grid-halo, rgba(0, 0, 0, 0.8)); stroke-width: 0.1px; stroke-linejoin: round; }
    .ui-grid-label[data-over] { fill: var(--ui-grid-over, var(--hot)); font-style: italic; }
    .ui-grid-marker circle, circle.ui-grid-marker { fill: var(--ui-grid-tone, var(--accent)); stroke: var(--ink); stroke-width: 2px; vector-effect: non-scaling-stroke; }
    .ui-grid-marker text { font: 700 0.42px var(--display); text-anchor: middle; dominant-baseline: central; fill: var(--accent-ink); }
    .ui-grid-pointed { fill: none; stroke: var(--ink); stroke-opacity: 0.7; stroke-width: 2px; vector-effect: non-scaling-stroke; }
    .ui-grid-cursor { fill: none; stroke: var(--ui-grid-cursor, var(--accent)); stroke-width: 3.5px; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { GridView, GRID_TONES, GRID_PATTERNS, GRID_LEAST_CELL_PX, GRID_KEYS_HINT });
})();
