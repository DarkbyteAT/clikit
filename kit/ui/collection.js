/**
 * Kit ui collection: things in a row, a column or a grid, and the surface each one sits on.
 *
 * Owns:  `Kit.ui.Card` (a surface with a title, text, a mark and a tag; a head for its tools and a foot for its
 *        buttons; a real <button> when it can be pressed), `Kit.ui.List` and `Kit.ui.Grid` (items with single or
 *        multiple selection, a listbox to assistive
 *        technology: arrows move, Home and End jump, Enter or Space selects).
 * Does not own: scrolling (wrap a long list in a ScrollPane) or where the items come from.
 *
 * @layer presentation
 * @needs core sfx ui ui/logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, useSignal, useRef, useKeptValue } = Kit.ui;
  const { rovingIndex, toggleSelection, isSelected } = Kit.uiLogic;
  const SELECT_KEYS = ['Enter', ' '];

  /**
   * A surface for one thing: a game, an item, an upgrade. With `onClick` it is a button; without, an article.
   * @param {Object} props
   * @param {string} props.title
   * @param {string} [props.text] one or two lines under the title
   * @param {string} [props.tag] a small accent line (a hook, a rarity, a price)
   * @param {string|number} [props.mark] a short leading badge (a number, an initial)
   * @param {string} [props.color] CSS colour of the mark and the tag (default: the accent token)
   * @param {function(MouseEvent): void} [props.onClick]
   * @param {boolean} [props.disabled]
   * @param {?string} [props.sound='tap'] Kit.sfx name played on a press
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @param {*} [props.children] extra content inside the card
   * @param {*} [props.head] a row above the card's body, for its title's tools and state (not with `onClick`)
   * @param {*} [props.foot] a row below the card's body, for its buttons (not with `onClick`)
   * @throws when a pressable card (with `onClick`) is given `head` or `foot`: a button cannot hold another control
   * @example html`<${Card} mark="3" title="Deep Vein" text="Break ore, pick a shaft" tag="Relics change the rules" onClick=${play} />`
   */
  const Card = ({ title, text, tag, mark, color, onClick, disabled, sound = 'tap', id, class: className, children, head, foot }) => {
    const headView = read(head);
    const footView = read(foot);
    if (onClick && (headView || footView)) {
      throw new Error('Kit.ui.Card: a pressable card cannot take `head` or `foot`, because a button cannot hold another control; fix: draw a plain Card and place its buttons in `foot`, or put the tool beside it.');
    }
    const body = html`${headView ? html`<div class="ui-card-head">${headView}</div>` : null}
      ${mark !== undefined ? html`<i class="ui-card-mark">${mark}</i>` : null}
      <span class="ui-card-body">
        ${title !== undefined && title !== null ? html`<b>${title}</b>` : null}
        ${text ? html`<span>${text}</span>` : null}
        ${tag ? html`<em>${tag}</em>` : null}
        ${children}
      </span>
      ${footView ? html`<div class="ui-card-foot">${footView}</div>` : null}`;
    const style = color ? `--ui-card-color: ${color}` : undefined;
    // A head or a foot takes a line of its own, so only a card that has one lets its parts wrap.
    const isFramed = Boolean(headView || footView);
    if (!onClick) return html`<article id=${id} class=${classes('ui-card', className)} style=${style} data-framed=${isFramed ? '' : undefined}>${body}</article>`;
    const press = (event) => {
      event.stopPropagation();
      if (sound) Kit.sfx.play(sound);
      onClick(event);
    };
    return html`<button type="button" id=${id} class=${classes('ui-card', className)} style=${style} disabled=${Boolean(read(disabled))} onClick=${press}>${body}</button>`;
  };

  /**
   * @typedef {Object} CollectionProps
   * @property {Object[]} items rows; each needs a unique `id` (or pass `idOf`)
   * @property {function(Object, boolean): *} [render] draws one item given (item, isSelected); default: its `label` or `name`
   * @property {*|Array|Object} [selected] the selection: an id (single) or array of ids (multiple), plain or a signal you own
   * @property {boolean} [multiple=false] toggle items in and out of the selection instead of replacing it
   * @property {function(*|Array, Object): void} [onSelect] called with (new selection, the item that was picked)
   * @property {function(Object): *} [idOf] how to read an item's id (default: `item.id`)
   * @property {function(Object): boolean} [isDisabled] items that cannot be picked
 * @property {function(Object): void} [onFocusItem] called with an item when it takes the focus (by an arrow key, Home or End) or is pressed, even one that cannot be picked, so a page can show more about the item a person is looking at
   * @property {string} label accessible name of the collection
   */

  /**
   * The shared listbox behind List and Grid; `layout` picks the arrangement.
   * @param {CollectionProps & {layout: string, minWidth?: string, class?: string}} props
   */
  const Collection = ({ layout, items, render = (item) => item.label || item.name, selected, multiple = false, onSelect, onFocusItem, idOf = (item) => item.id, isDisabled = () => false, label, minWidth, class: className }) => {
    const [selection, setSelection] = useKeptValue(selected);
    const focusIndex = useSignal(0);
    const box = useRef(null);
    // Two picks before a redraw still toggle both, as reading the latest signal value did before the copy followed its prop.
    const latest = useRef(selection);
    latest.current = selection;
    const pick = (item) => {
      if (isDisabled(item)) return;
      Kit.sfx.play('click');
      const next = toggleSelection(latest.current, idOf(item), multiple);
      latest.current = next;
      setSelection(next);
      if (onSelect) onSelect(next, item);
    };
    const onKeyDown = (event) => {
      const index = [...box.current.children].indexOf(event.target);
      if (index < 0) return;
      if (SELECT_KEYS.includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        return pick(items[index]);
      }
      const target = rovingIndex(event.key, index, items.length, (candidate) => isDisabled(items[candidate]));
      if (target < 0) return;
      event.preventDefault();
      event.stopPropagation();
      focusIndex.value = target;
      box.current.children[target].focus();
    };
    // Exactly one item is in the Tab order (the last one focused), so Tab leaves the list instead of walking it.
    const tabStop = Math.min(read(focusIndex), items.length - 1);
    return html`<div
      class=${classes('ui-collection', className)}
      data-layout=${layout}
      role="listbox"
      aria-label=${label}
      aria-multiselectable=${multiple ? 'true' : undefined}
      style=${minWidth ? `--ui-cell: ${minWidth}` : undefined}
      ref=${box}
      onKeyDown=${onKeyDown}
    >
      ${items.map((item, index) => {
        const isOn = isSelected(selection, idOf(item));
        return html`<div
          class="ui-option"
          role="option"
          key=${idOf(item)}
          aria-selected=${String(isOn)}
          aria-disabled=${isDisabled(item) ? 'true' : undefined}
          tabindex=${index === tabStop ? 0 : -1}
          onFocus=${onFocusItem ? () => onFocusItem(item) : undefined}
          onClick=${(event) => {
            event.stopPropagation();
            focusIndex.value = index;
            if (onFocusItem) onFocusItem(item);
            pick(item);
          }}
        >
          ${render(item, isOn)}
        </div>`;
      })}
    </div>`;
  };

  /**
   * A vertical list with selection.
   * @param {CollectionProps} props
   * @complexity O(items) elements; a selection change re-renders the list once
   * @example html`<${List} label="Bait" items=${baits} selected=${chosenBait} render=${(bait) => html`${bait.name} <small>${bait.count}</small>`} />`
   */
  const List = (props) => html`<${Collection} ...${props} layout="list" />`;

  /**
   * A grid with selection; columns are as many as fit at `minWidth` each.
   * @param {CollectionProps & {minWidth?: string}} props `minWidth` is a CSS length (default 96px)
   * @complexity O(items) elements; a selection change re-renders the grid once
   * @example html`<${Grid} label="Seeds" multiple items=${seeds} selected=${picked} minWidth="72px" />`
   */
  const Grid = (props) => html`<${Collection} ...${props} layout="grid" />`;

  css(`
    .ui-card {
      --ui-card-color: var(--accent); pointer-events: auto; display: flex; align-items: center; gap: 12px; min-height: var(--ui-hit); min-width: 0; padding: 10px var(--ui-pad);
      text-align: left; color: var(--ink); background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius-lg); box-shadow: var(--shadow);
      transition: transform var(--ui-speed), border-color var(--ui-speed);
    }
    button.ui-card:active:not(:disabled) { transform: scale(.98); border-color: var(--ui-card-color); }
    button.ui-card:disabled { opacity: .5; }
    .ui-card-mark { flex: none; width: 40px; height: 40px; display: grid; place-items: center; border-radius: var(--radius); background: var(--ui-card-color); color: #0a0d1c; font: 700 20px var(--display); font-style: normal; }
    .ui-card-body { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .ui-card-body b { font: 700 var(--ui-subtitle-size)/1.2 var(--display); }
    .ui-card-body span { color: var(--dim); font-size: 13px; line-height: 1.3; }
    .ui-card-body em { font-style: normal; font-size: 11px; letter-spacing: .04em; color: var(--ui-card-color); }
    .ui-card[data-framed] { flex-wrap: wrap; }
    .ui-card[data-framed] > .ui-card-body { flex: 1 1 0; }
    .ui-card-head, .ui-card-foot { flex: 1 1 100%; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--ui-gap); }
    .ui-card-foot { justify-content: flex-end; }
    .ui-collection { display: flex; flex-direction: column; gap: 4px; min-width: 0; pointer-events: auto; }
    .ui-collection[data-layout="grid"] { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(var(--ui-cell, 96px), 100%), 1fr)); gap: var(--ui-gap); }
    .ui-option {
      min-height: var(--ui-hit); padding: 8px var(--ui-pad); display: flex; align-items: center; gap: var(--ui-gap); cursor: pointer; color: var(--ink);
      background: var(--panel); border: var(--border) solid var(--line); border-radius: var(--radius); transition: border-color var(--ui-speed), background var(--ui-speed);
    }
    .ui-collection[data-layout="grid"] .ui-option { flex-direction: column; justify-content: center; text-align: center; }
    .ui-option[aria-selected="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
    .ui-option[aria-selected="true"]::after { content: ""; flex: none; margin-left: auto; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
    .ui-collection[data-layout="grid"] .ui-option[aria-selected="true"]::after { margin: 0; }
    /* An option that cannot be picked keeps its words at full ink: fading it by opacity took them to about 2.4:1, and the
       secondary ink is under 4.5:1 in some skins. It says so by other means: no surface of its own, a not-allowed
       pointer, and a struck circle at its end, a "no entry" sign in the accent a warning uses. */
    .ui-option[aria-disabled="true"] { background: transparent; cursor: not-allowed; }
    .ui-option[aria-disabled="true"]::after {
      content: ""; flex: none; margin-left: auto; width: .85em; height: .85em; box-sizing: border-box; border: 2px solid var(--accent); border-radius: 50%;
      background: linear-gradient(45deg, transparent calc(50% - 1px), var(--accent) calc(50% - 1px), var(--accent) calc(50% + 1px), transparent calc(50% + 1px));
    }
    .ui-collection[data-layout="grid"] .ui-option[aria-disabled="true"]::after { margin: 0; }
    .ui-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    /* Inset: a list usually sits in a scrolling box, which would cut off a ring drawn outside the option. */
    .ui-option:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Card, List, Grid });
})();
