/**
 * Kit ui reading list: a long list of rows to choose from, with the text of the row being looked at read beside it.
 *
 * Owns:  `Kit.ui.ReadingList`: a named group of a search field (only past Kit.uiLogic.READING_LIST_SEARCH_FROM rows,
 *        twelve), a scrolling `List` of rows (a name, one quiet line, and why a row cannot be chosen), and a reading
 *        pane that shows the row in focus, or else the chosen one. Side by side when its own container is wide
 *        enough (a container query), the pane under the list when it is not. One choice, or several up to a most:
 *        at the most, the rows not chosen say why they cannot be. Keyboard and screen reader as `List`: one Tab
 *        stop, arrows, Home and End move the focus (and the pane follows), Enter or Space chooses.
 * Does not own: what a row says in the pane (the page's `reading`), the listbox itself (`Kit.ui.List`), the
 *        search field (`Kit.ui.TextField`), scrolling (`Kit.ui.ScrollPane`), or the checks, search and words
 *        (kit/ui/pick-logic.js).
 *
 * The conventions are Baldur's Gate 3's and Solasta's character creation (a list of options with the one in focus
 * described beside it, before it is chosen) and D&D Beyond's builder and spell lists (a search over a long list,
 * a count of picks against a limit).
 *
 * @layer presentation
 * @needs core ui ui/logic ui/pick-logic ui/core ui/layout ui/scroll ui/collection ui/field ui/section
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, uid, useSignal, useRef, useKeptValue, List, ScrollPane, TextField, Empty, Note } = Kit.ui;
  const { readingListChecked, readingListShown, readingListLimited, pickWords, READING_LIST_WORDS, isSelected } = Kit.uiLogic;

  /** Fills `{name}` holes in one of the list's words. */
  const filled = (template, values) => template.replace(/\{(\w+)\}/g, (hole, name) => (name in values ? String(values[name]) : hole));

  /**
   * One row as the list draws it: its name, its line, and why it cannot be chosen. All of it is the option's name.
   * @param {Object} row a checked row
   * @returns {Object} a vnode
   */
  const RowView = (row) => html`<span class="ui-reading-row">
    <b class="ui-reading-row-name">${row.label}</b>
    ${row.line ? html`<small class="ui-reading-row-line">${row.line}</small>` : null}
    ${row.disabled === true ? html`<small class="ui-reading-row-why">${row.why}</small>` : null}
  </span>`;

  /**
   * The list with its reading pane. Any prop may be a plain value or a signal.
   * @param {Object} props
   * @param {string|Object} props.label the list's name ("Seeds"), said by a screen reader
   * @param {Array<{id: string, label: string, line?: string, keywords?: string, disabled?: boolean, why?: string}>|Object} props.rows
   *   the rows in order; a disabled row must say why (Kit.uiLogic.readingListChecked refuses one that does not)
   * @param {function(Object): *} props.reading what the pane shows for a row: text or a template
   * @param {string|string[]|Object} [props.selected] the chosen id (or ids, with `multiple`): a signal you own (two-way), or a plain value the list keeps and follows at once when you pass another
   * @param {function(*, Object): void} [props.onSelect] called with the new selection and the row picked
   * @param {boolean} [props.multiple=false] several rows may be chosen; a press toggles a row in and out
   * @param {number} [props.most] with `multiple`, how many may be chosen; the count is shown and the rest refuse with a reason
   * @param {number} [props.searchFrom] more rows than this offer a search (Kit.uiLogic.READING_LIST_SEARCH_FROM, twelve, by default)
   * @param {Record<string, string>} [props.words] laid over Kit.uiLogic.READING_LIST_WORDS
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @complexity O(rows) elements a drawing; a search is O(rows x words x text length)
   * @example
   * html`<${ReadingList} label="Seeds" rows=${seeds} selected=${chosenSeed} reading=${(seed) => seed.about} />`
   */
  const ReadingList = ({ label, rows, reading, selected, onSelect, multiple = false, most, searchFrom, words, id, class: className }) => {
    const [selectedValue, setSelectedValue] = useKeptValue(selected);
    const query = useSignal('');
    const lookedAt = useSignal(null);
    const ids = useRef(null);
    if (!ids.current) ids.current = { pane: uid('reading'), group: uid('reading-group') };
    const said = pickWords(READING_LIST_WORDS, words, 'ReadingList');
    const checked = readingListChecked({ label: read(label), rows: read(rows), selected: selectedValue, multiple, most });
    const chosenIds = multiple ? checked.selected : checked.selected === null ? [] : [checked.selected];
    const limited = readingListLimited(checked.rows, chosenIds, checked.most, words);
    const shown = readingListShown(limited, query.value, searchFrom === undefined ? undefined : { searchFrom });
    const byId = (rowId) => limited.find((row) => row.id === rowId) || null;
    const shownById = (rowId) => shown.rows.find((row) => row.id === rowId) || null;
    // The pane reads the row in focus while the search still shows it; else the row chosen last.
    const readRow = shownById(lookedAt.value) || byId(chosenIds[chosenIds.length - 1]);
    const select = (next, row) => {
      lookedAt.value = row.id;
      setSelectedValue(next);
      if (onSelect) onSelect(next, row);
    };
    const list = shown.rows.length
      ? html`<${List} label=${checked.label} items=${shown.rows} selected=${checked.selected} multiple=${multiple} render=${RowView} isDisabled=${(row) => row.disabled === true} onSelect=${select} onFocusItem=${(row) => (lookedAt.value = row.id)} />`
      : html`<${Empty} variant="line" title=${checked.rows.length ? filled(said.noMatch, { query: query.value.trim() }) : said.empty} />`;
    return html`<div id=${id} class=${classes('ui-reading-flow', className)}>
      <div class="ui-reading-list" role="group" aria-labelledby=${ids.current.group} data-reading=${readRow ? '' : undefined}>
        <span class="ui-visually-hidden" id=${ids.current.group}>${checked.label}</span>
        <div class="ui-reading-side">
          ${shown.isSearchShown || checked.most !== null
            ? html`<div class="ui-reading-head">
                ${shown.isSearchShown ? html`<${TextField} type="search" label=${said.search} hideLabel placeholder=${said.search} value=${query} class="ui-reading-search" />` : null}
                ${checked.most !== null ? html`<${Note} class="ui-reading-count">${filled(said.chosen, { count: chosenIds.length, most: checked.most })}<//>` : null}
              </div>`
            : null}
          <${ScrollPane} fill label=${checked.label} class="ui-reading-rows">${list}<//>
        </div>
        <${ScrollPane} fill label=${readRow ? readRow.label : checked.label} class="ui-reading-pane" id=${ids.current.pane}>
          ${readRow
            ? html`<div class="ui-reading-text" data-chosen=${isSelected(checked.selected, readRow.id) ? '' : undefined}>
                <p class="ui-reading-title">${readRow.label}</p>
                ${readRow.disabled === true ? html`<${Note} tone="warn">${readRow.why}<//>` : null}
                <div class="ui-reading-body">${reading ? reading(readRow) : null}</div>
              </div>`
            : html`<${Empty} variant="line" title=${said.nothingRead} />`}
        <//>
      </div>
    </div>`;
  };

  css(`
    .ui-reading-flow { container-type: inline-size; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    /* Narrow: the list alone until there is a row to read, then the pane under it. Wide: side by side, the pane always there. */
    .ui-reading-list { flex: 1 1 auto; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); gap: var(--ui-gap); min-height: 0; pointer-events: auto; color: var(--ink); }
    .ui-reading-list[data-reading] { grid-template-rows: minmax(0, 1.3fr) minmax(0, 1fr); }
    .ui-reading-list:not([data-reading]) > .ui-reading-pane { display: none; }
    @container (min-width: 520px) {
      .ui-reading-list, .ui-reading-list[data-reading] { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); grid-template-rows: minmax(0, 1fr); }
      .ui-reading-list:not([data-reading]) > .ui-reading-pane { display: block; }
    }
    .ui-reading-side { display: flex; flex-direction: column; gap: 6px; min-height: 0; min-width: 0; }
    .ui-reading-head { display: flex; flex-direction: column; gap: 4px; }
    .ui-reading-count { padding-inline: 10px; }
    .ui-reading-rows .ui-collection { gap: 2px; }
    .ui-reading-rows .ui-option { border-color: transparent; background: transparent; padding: 6px 10px; }
    .ui-reading-rows .ui-option:hover:not([aria-disabled="true"]) { background: color-mix(in srgb, var(--ink) 7%, transparent); }
    .ui-reading-rows .ui-option[aria-selected="true"] { background: var(--accent-soft); box-shadow: none; }
    .ui-reading-row { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .ui-reading-row-name { font: 700 var(--ui-button-size) var(--display); line-height: 1.2; }
    .ui-reading-row-line, .ui-reading-row-why { color: var(--dim); font-size: var(--ui-note-size); line-height: 1.3; }
    /* A row that cannot be chosen keeps its name and its reason at full ink, upright, and says so by a mark: a struck
       circle before the reason, as a "no entry" sign, in the accent the warning note uses. */
    /* The reading list puts its sign before the reason, so the option's own sign at its end is left out. */
    .ui-reading-rows .ui-option[aria-disabled="true"]::after { content: none; }
    .ui-reading-row-why { display: flex; align-items: baseline; gap: 6px; color: var(--ink); font-style: normal; }
    .ui-reading-row-why::before {
      content: ""; flex: none; align-self: center; width: .85em; height: .85em; box-sizing: border-box; border: 2px solid var(--accent); border-radius: 50%;
      background: linear-gradient(45deg, transparent calc(50% - 1px), var(--accent) calc(50% - 1px), var(--accent) calc(50% + 1px), transparent calc(50% + 1px));
    }
    .ui-reading-pane { border-radius: var(--radius-lg); background: color-mix(in srgb, var(--ink) 5%, transparent); }
    .ui-reading-text, .ui-reading-pane > .ui-empty { display: flex; flex-direction: column; gap: 8px; padding: 12px var(--ui-pad); }
    .ui-reading-title { margin: 0; font: 700 var(--ui-subtitle-size) var(--display); }
    .ui-reading-body { color: var(--ink); font-size: 14px; line-height: 1.5; }
    .ui-reading-body p { margin: 0 0 8px; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { ReadingList });
})();
