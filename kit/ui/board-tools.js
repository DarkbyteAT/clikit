/**
 * Kit ui board tools: a small rail for choosing what the hand does on a board.
 *
 * Owns:  `Kit.ui.BoardTools`: one button a tool (only those the person may use), the options of the tool in
 *        hand (ink colour and shape, the shape and size of an area, the fog brush), and a clear-all button for
 *        someone who may clear. It keeps no tool of its own: the page holds the tool and hands it back in.
 * Does not own: the board (kit/ui/board.js takes the same `tool` and `can`), what a tool does
 *        (kit/board-gestures.js), or where the rail sits (the page places it; it lies down when told to).
 *
 * @layer presentation
 * @needs core ui ui/core board-geometry board-gestures
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, useRef } = Kit.ui;
  const { TOOLS, toolOf } = Kit.boardGestures;
  const { TEMPLATE_SHAPES, DEFAULT_SCALE } = Kit.boardGeometry;

  /** The tools in rail order, each with the key that picks it and its drawing (stroked paths in a 24 by 24 box). */
  const TOOL_ROWS = [
    { id: 'select', key: 'v', icon: 'M5 3 L5 19 L9.5 14.8 L12.6 21 L15 19.9 L12 13.8 L18 13.5 Z' },
    { id: 'pan', key: 'h', icon: 'M12 2.5 V21.5 M2.5 12 H21.5 M12 2.5 L9 5.5 M12 2.5 L15 5.5 M12 21.5 L9 18.5 M12 21.5 L15 18.5 M2.5 12 L5.5 9 M2.5 12 L5.5 15 M21.5 12 L18.5 9 M21.5 12 L18.5 15' },
    { id: 'ruler', key: 'r', icon: 'M3 17 L17 3 L21 7 L7 21 Z M8 14 L9.6 15.6 M11 11 L12.6 12.6 M14 8 L15.6 9.6' },
    { id: 'ping', key: 'p', icon: 'M12 10.2 a1.8 1.8 0 1 0 0.01 0 Z M12 6 a6 6 0 1 0 0.01 0 Z M12 2 a10 10 0 1 0 0.01 0 Z' },
    { id: 'draw', key: 'd', icon: 'M4 20 L5 15 L16 4 L20 8 L9 19 Z M14 6 L18 10' },
    { id: 'erase', key: 'e', icon: 'M9 20 L3 14 L13 4 L21 12 L13 20 Z M8 9 L16 17 M9 20 H21' },
    { id: 'template', key: 'a', icon: 'M12 3 L4 19 Q12 23 20 19 Z M7.2 12.6 Q12 14.6 16.8 12.6' },
    { id: 'fog', key: 'f', icon: 'M7 18 a4 4 0 0 1 0 -8 a5 5 0 0 1 9.6 -1.2 A4.5 4.5 0 0 1 17 18 Z' },
  ];
  const CLEAR_ICON = 'M5 7 H19 M9 7 V4 H15 V7 M7 7 L8 20 H16 L17 7 M10 10 V17 M14 10 V17';
  /** The inks a pen offers: readable on dark stone, and apart from each other for people who tell colours apart poorly. */
  const INKS = [
    { colour: '#ffc145', label: 'Amber' },
    { colour: '#ff6b6b', label: 'Red' },
    { colour: '#5ec8ff', label: 'Blue' },
    { colour: '#7ddc8a', label: 'Green' },
    { colour: '#f4f1e8', label: 'Chalk' },
  ];
  const PEN_SHAPES = [
    { id: 'stroke', label: 'Freehand' },
    { id: 'line', label: 'Line' },
    { id: 'box', label: 'Box' },
    { id: 'circle', label: 'Circle' },
    { id: 'text', label: 'Words' },
  ];
  /** The most letters a note on the board holds: a label, not a letter. */
  const MOST_NOTE_LETTERS = 40;
  /** The lengths an area steps through, in cells: 5 to 60 ft at five feet a cell. */
  const AREA_CELLS = [1, 2, 3, 4, 6, 8, 12];
  /** The fog brush sizes, in cells of radius. */
  const BRUSH_CELLS = [0, 1, 2];

  css(`
    .ui-board-tools { position: relative; display: flex; flex-direction: column; gap: 3px; padding: 5px; pointer-events: auto; width: max-content;
      background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius-lg); backdrop-filter: blur(var(--blur)); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5); }
    .ui-board-tools[data-lying] { flex-direction: row; }
    .ui-board-tools-button { display: grid; place-items: center; width: 40px; height: 40px; border-radius: var(--radius); color: var(--dim); transition: background var(--ui-speed, 0.12s), color var(--ui-speed, 0.12s); }
    @media (pointer: coarse) { .ui-board-tools-button { width: 44px; height: 44px; } }
    .ui-board-tools-button:hover { color: var(--ink); background: color-mix(in srgb, var(--ink) 9%, transparent); }
    .ui-board-tools-button[aria-pressed="true"] { color: var(--accent-ink); background: var(--accent); box-shadow: 0 0 14px color-mix(in srgb, var(--accent) 45%, transparent); }
    .ui-board-tools-button svg { width: 21px; height: 21px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
    .ui-board-tools-rule { align-self: stretch; margin: 2px 4px; border-top: var(--border) solid var(--line); border-left: var(--border) solid var(--line); }
    .ui-board-tools-options { position: absolute; left: calc(100% + 8px); top: 0; display: flex; flex-direction: column; gap: 6px; padding: 8px; width: max-content; max-width: 240px;
      background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius-lg); backdrop-filter: blur(var(--blur)); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5); }
    .ui-board-tools[data-lying] .ui-board-tools-options { left: 0; top: auto; bottom: calc(100% + 8px); }
    .ui-board-tools-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .ui-board-tools-words { flex: 1; min-width: 150px; height: 32px; padding: 0 10px; border-radius: var(--radius); font: 500 13px var(--body); color: var(--ink); background: color-mix(in srgb, var(--ink) 8%, transparent); border: var(--border) solid var(--line); }
    .ui-board-tools-words:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .ui-board-tools-chip { min-width: 30px; height: 30px; padding: 0 9px; border-radius: 99px; font: 600 12px var(--body); color: var(--ink); background: color-mix(in srgb, var(--ink) 8%, transparent); border: var(--border) solid transparent; }
    .ui-board-tools-chip[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
    .ui-board-tools-ink { width: 26px; height: 26px; padding: 0; border-radius: 50%; background: var(--ink-colour); box-shadow: inset 0 0 0 2px rgba(0, 0, 0, 0.45); }
    .ui-board-tools-ink[aria-pressed="true"] { box-shadow: inset 0 0 0 2px rgba(0, 0, 0, 0.45), 0 0 0 2px var(--panel), 0 0 0 4px var(--ink-colour); }
  `, { lowSpecificity: true });

  /** A drawing of the rail's own, by its path. */
  const Icon = ({ path }) => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d=${path} /></svg>`;

  /** One choice among several: a pill that is pressed when it is the one in use. */
  const Chip = ({ label, isOn, onPick }) => html`<button type="button" class="ui-board-tools-chip" aria-pressed=${isOn ? 'true' : 'false'} onClick=${onPick}>${label}</button>`;

  /**
   * The options each tool shows while it is in hand, by tool id. Each returns rows of controls; `change` hands
   * the page the tool with some options replaced.
   */
  const OPTIONS = {
    draw: (tool, change) => [
      html`<div class="ui-board-tools-row" role="group" aria-label="Ink">${INKS.map((ink) => html`<button type="button" class="ui-board-tools-ink" style=${'--ink-colour: ' + ink.colour} aria-label=${ink.label} title=${ink.label} aria-pressed=${tool.colour === ink.colour ? 'true' : 'false'} onClick=${() => change({ colour: ink.colour })}></button>`)}</div>`,
      html`<div class="ui-board-tools-row" role="group" aria-label="Shape">${PEN_SHAPES.map((shape) => html`<${Chip} label=${shape.label} isOn=${tool.shape === shape.id} onPick=${() => change({ shape: shape.id })} />`)}</div>`,
      // Words are typed here and then placed with a tap on the board.
      tool.shape === 'text'
        ? html`<div class="ui-board-tools-row"><input class="ui-board-tools-words" type="text" maxlength=${MOST_NOTE_LETTERS} placeholder="Type, then tap the board" aria-label="Words to place on the board" value=${tool.text || ''} onInput=${(event) => change({ text: event.target.value })} /></div>`
        : null,
    ],
    template: (tool, change, scale) => [
      html`<div class="ui-board-tools-row" role="group" aria-label="Area shape">${Object.keys(TEMPLATE_SHAPES).map((id) => html`<${Chip} label=${TEMPLATE_SHAPES[id].label} isOn=${tool.shape === id} onPick=${() => change({ shape: id })} />`)}</div>`,
      html`<div class="ui-board-tools-row" role="group" aria-label="Area size">${AREA_CELLS.map((cells) => html`<${Chip} label=${cells * scale.unitsPerCell + ' ' + scale.unitName} isOn=${tool.size === cells * scale.unitsPerCell} onPick=${() => change({ size: cells * scale.unitsPerCell })} />`)}</div>`,
    ],
    fog: (tool, change) => [
      html`<div class="ui-board-tools-row" role="group" aria-label="Fog">
        <${Chip} label="Show to players" isOn=${tool.reveal !== false} onPick=${() => change({ reveal: true })} />
        <${Chip} label="Keep from players" isOn=${tool.reveal === false} onPick=${() => change({ reveal: false })} />
      </div>`,
      html`<div class="ui-board-tools-row" role="group" aria-label="Brush size">${BRUSH_CELLS.map((cells) => html`<${Chip} label=${2 * cells + 1 + ' wide'} isOn=${tool.size === cells} onPick=${() => change({ size: cells })} />`)}</div>`,
    ],
    ping: (tool, change, _scale, can) =>
      can.pingPullsView ? [html`<div class="ui-board-tools-row"><${Chip} label="Bring everyone's view here" isOn=${tool.pullsView === true} onPick=${() => change({ pullsView: !tool.pullsView })} /></div>`] : [],
  };

  /** The tool rows a person may use, in rail order. */
  const allowedTools = (can, ids) => TOOL_ROWS.filter((row) => (!ids || ids.includes(row.id)) && (!TOOLS[row.id].needs || TOOLS[row.id].needs(can)));

  /**
   * A rail of board tools. The page holds the tool: hand it in, and take the next one from `onTool`.
   * @param {Object} props
   * @param {Object} [props.tool]       the tool in hand: { id, ...options }; default { id: 'select' }. May be a signal
   * @param {Object} [props.can]        the same capabilities the board is handed; tools the person may not use are not shown. May be a signal
   * @param {Object} [props.scale]      the board's scale, for naming area sizes in its units
   * @param {string[]} [props.tools]    which tool ids to offer, when not all
   * @param {boolean} [props.lying]     lay the rail along the bottom of a narrow screen instead of standing it up
   * @param {string} [props.label='Board tools']
   * @param {function(Object): void} props.onTool           the tool the person picked, with the options it was last used with
   * @param {function(): void} [props.onMarksCleared]       the person asked to clear every drawing (shown only with can.clearAll)
   * @param {string} [props.class]
   * @example html`<${Kit.ui.BoardTools} tool=${tool} can=${can} onTool=${(next) => (tool.value = next)} />`
   */
  const BoardTools = ({ tool, can, scale, tools, lying, label = 'Board tools', onTool, onMarksCleared, class: className }) => {
    const allowed = read(can) || {}, whole = { ...DEFAULT_SCALE, ...(read(scale) || {}) };
    // The rail shows what the board does: a tool this person may not use is the plain one in both, by one rule,
    // so the options of a tool they were never offered (the fog brush, to a player) are never on the rail.
    const filled = toolOf({ tool: read(tool), can: allowed }), inHand = filled;
    // The options each tool was last used with, so picking the pen again brings back its ink.
    const remembered = useRef({});
    remembered.current[inHand.id] = inHand;
    const pick = (id) => onTool({ ...(TOOLS[id].defaults || {}), ...(remembered.current[id] || {}), id });
    const change = (options) => onTool({ ...filled, ...options });
    const options = OPTIONS[inHand.id] ? OPTIONS[inHand.id](filled, change, whole, allowed) : [];
    return html`<div class=${classes('ui-board-tools', className)} role="toolbar" aria-label=${label} aria-orientation=${read(lying) ? 'horizontal' : 'vertical'} data-lying=${read(lying) ? '' : undefined}>
      ${allowedTools(allowed, read(tools)).map((row) => html`<button type="button" class="ui-board-tools-button" aria-label=${TOOLS[row.id].label} title=${TOOLS[row.id].label + ' (' + row.key.toUpperCase() + ')'} aria-keyshortcuts=${row.key} aria-pressed=${inHand.id === row.id ? 'true' : 'false'} onClick=${() => pick(row.id)}><${Icon} path=${row.icon} /></button>`)}
      ${allowed.clearAll && onMarksCleared ? html`<span class="ui-board-tools-rule"></span><button type="button" class="ui-board-tools-button" aria-label="Clear all drawings" title="Clear all drawings" onClick=${onMarksCleared}><${Icon} path=${CLEAR_ICON} /></button>` : null}
      ${options.length ? html`<div class="ui-board-tools-options" role="group" aria-label=${TOOLS[inHand.id].label + ' options'}>${options}</div>` : null}
    </div>`;
  };

  /**
   * The tool a key picks on the rail, for a page that wants the rail's shortcuts.
   * @param {string} key    KeyboardEvent.key
   * @param {Object} [can]  capabilities
   * @param {string[]} [ids]  the tool ids the rail offers, when not all (its `tools` prop)
   * @returns {string|null} a tool id the person may use, or null
   * @complexity O(tools): the rail's rows are looked through once
   */
  const boardToolForKey = (key, can = {}, ids) => {
    const row = allowedTools(can, ids).find((candidate) => candidate.key === String(key).toLowerCase());
    return row ? row.id : null;
  };

  Object.assign(Kit.ui, { BoardTools, boardToolForKey });
})();
