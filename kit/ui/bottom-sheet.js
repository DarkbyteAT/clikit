/**
 * Kit ui bottom sheet: a phone's panel along the bottom edge that stays open beside the content, with its tabs.
 *
 * Owns:  `Kit.ui.BottomSheet` (a handle that hides the panel down to its tabs and shows it again, controls of the
 *        page's standing just above its top edge (so they rise and fall with it and never cover it), the chosen tab's panel, and a row of up to five tabs with an
 *        icon or words, a count badge or word dot and a spoken name; every tab's panel is drawn and all but the shown one hidden, so what was typed in
 *        one is still there when it is chosen again; Escape hides it and the focus goes to its tab; the arrows,
 *        Home and End move along the tabs).
 * Does not own: which tab is chosen or whether the panel is open (the page's state, told through `onOpen`), where
 *        it stands (the page puts it at the bottom of its layer), or what the panels hold. The kit's `Sheet` is modal
 *        and is another thing: this panel leaves the content above it in reach. The decisions are `Kit.uiLogic`'s
 *        (ui/window-logic.js).
 *
 * @layer presentation
 * @needs core ui ui/logic ui/window-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, css, classes, read, uid } = Kit.ui;
  const { rovingIndex, bottomSheetChecked, bottomSheetMarkOf, bottomSheetTabOf, bottomSheetToggled } = Kit.uiLogic;

  /** The words a bottom panel says until the caller gives its own: the handle's spoken name, open and hidden. */
  const BOTTOM_SHEET_WORDS = Object.freeze({ show: 'Show panel', hide: 'Hide panel' });

  /** A value as a message quotes it: text in quotes, anything else as it prints. */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));
  /** @param {*} value @returns {boolean} whether it is text with something in it */
  const hasWords = (value) => typeof value === 'string' && value.trim() !== '';

  /**
   * The caller's words laid over the kit's, each checked.
   * @param {Object<string, string>|undefined} words
   * @returns {typeof BOTTOM_SHEET_WORDS}
   * @throws when a word is not one the panel says, or is not text with words in it
   */
  const sheetWordsOf = (words) => {
    if (words === undefined || words === null) return BOTTOM_SHEET_WORDS;
    Object.keys(words).forEach((name) => {
      if (!(name in BOTTOM_SHEET_WORDS)) throw new Error('Kit.ui.BottomSheet: words has no ' + quoted(name) + '; fix: give any of ' + Object.keys(BOTTOM_SHEET_WORDS).join(', '));
      if (!hasWords(words[name])) throw new Error('Kit.ui.BottomSheet: words.' + name + ' is ' + quoted(words[name]) + '; fix: give the words as text, or leave them out for ' + quoted(BOTTOM_SHEET_WORDS[name]));
    });
    return { ...BOTTOM_SHEET_WORDS, ...words };
  };

  /**
   * The arrows, Home and End move the focus along the tabs; Enter or Space then shows the one focused. Keys held with
   * Ctrl, Alt or Meta are the browser's.
   * @param {KeyboardEvent} event
   */
  const onTabsKey = (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const tabs = /** @type {HTMLElement[]} */ ([...(/** @type {Element} */ (event.currentTarget)).querySelectorAll('[role="tab"]')]);
    const target = rovingIndex(event.key, tabs.indexOf(/** @type {HTMLElement} */ (document.activeElement)), tabs.length);
    if (target < 0) return;
    event.preventDefault();
    // The arrows belong to the tabs here, not to the board or the game above the panel.
    event.stopPropagation();
    tabs[target].focus();
  };

  /**
   * A tab's mark drawn: a count's text in a badge, or a small dot for a word, in its tone. A word draws no text, so it
   * cannot run into the next tab; the tab's accessible name and hover hint say it. Both are hidden from a screen
   * reader here because the tab's name carries them.
   * @param {?{kind: 'count'|'word', text: string}} mark from bottomSheetMarkOf
   * @param {string} [tone] the mark's colour
   * @returns {*} null when the tab has none
   */
  const markDrawnOf = (mark, tone) => (mark === null ? null : html`<span class="ui-bottom-sheet-mark" data-kind=${mark.kind} data-tone=${tone} aria-hidden="true">${mark.kind === 'count' ? mark.text : null}</span>`);

  /** The words a screen reader hears for a tab: its own name, else its label with its mark. */
  const spokenNameOf = (tab, mark) => {
    if (hasWords(tab.name)) return tab.name;
    if (!hasWords(tab.label)) return undefined;
    return mark === null ? undefined : tab.label + ', ' + mark.text;
  };

  /** A word mark's hover hint: the word the dot stands for, since a dot draws none. */
  const hoverHintOf = (mark) => (mark !== null && mark.kind === 'word' ? mark.text : undefined);

  /**
   * A phone's panel along the bottom edge that stays open beside the content: a handle, the chosen tab's panel and a
   * row of tabs. Pressing a tab shows it (`onOpen(id)`); the handle hides the panel down to its tabs (`onOpen(null)`)
   * and shows the selected tab again; Escape inside it hides it and puts the focus on its tab. Hidden, it covers no
   * more than its handle and its tabs, so the content above it is always one press away.
   * @param {Object} props
   * @param {string} props.label its name for a screen reader, such as "Panels"
   * @param {Array<{id: string, label?: string, name?: string, icon?: *, content?: *, selected?: boolean, mark?: string|number, markTone?: 'good'|'warn'|'bad'}>} props.tabs
   *   one to five tabs; `label` is its visible words (or an `icon` with `name` when there are none), `name` its
   *   accessible name separate from `mark`, `mark` a count badge or word dot, `selected` is the one shown while open
   *   (the first when none is), `content` what it shows
   * @param {boolean} props.open whether a tab's panel is showing
   * @param {function(?string): void} props.onOpen called with the tab to show, or null to hide the panel down to its tabs
   * @param {*} [props.head] the page's controls (a board's Fit, say), standing just above the panel's top edge at its left,
   *   over the content: they rise and fall with the panel, are there whether it is open or not, and never cover it
   * @param {Partial<typeof BOTTOM_SHEET_WORDS>} [props.words] the handle's spoken words, over the kit's
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when there is no label, no onOpen, open is not true or false, or the tabs are malformed (see bottomSheetChecked)
   * @example
   * html`<${BottomSheet} label="Panels" open=${isOpen.value} onOpen=${(id) => { if (id) chosen.value = id; isOpen.value = id !== null; }}
   *   tabs=${[{ id: 'bag', label: 'Bag', icon: bagIcon, content: bag, selected: chosen.value === 'bag' }]} />`
   */
  const BottomSheet = ({ label, tabs, open, onOpen, head, words, class: className, id }) => {
    const labelText = read(label);
    if (!hasWords(labelText)) throw new Error('Kit.ui.BottomSheet: label is ' + quoted(labelText) + '; fix: name the panel for a screen reader, such as "Panels"');
    if (typeof onOpen !== 'function') throw new Error('Kit.ui.BottomSheet: onOpen is ' + quoted(onOpen) + '; fix: pass a function that stores the tab to show, or null for a hidden panel');
    const isOpen = read(open);
    if (typeof isOpen !== 'boolean') throw new Error('Kit.ui.BottomSheet: open is ' + quoted(isOpen) + '; fix: true while a tab\'s panel shows, false while the panel is hidden down to its tabs');
    const checked = bottomSheetChecked(read(tabs));
    const said = sheetWordsOf(words);
    const shownId = bottomSheetTabOf(checked);
    const groupId = uid('sheet');
    const tabIdOf = (tab) => groupId + '-tab-' + tab.id;
    const panelIdOf = (tab) => groupId + '-panel-' + tab.id;
    /** Escape hides an open panel and puts the focus on the tab it showed, which stays in reach. @param {KeyboardEvent} event */
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || !isOpen) return;
      event.preventDefault();
      event.stopPropagation();
      const shownTab = /** @type {?HTMLElement} */ ((/** @type {Element} */ (event.currentTarget)).querySelector('[role="tab"][tabindex="0"]'));
      onOpen(null);
      if (shownTab) shownTab.focus({ preventScroll: true });
    };
    const toggle = (event) => {
      event.stopPropagation();
      onOpen(bottomSheetToggled(isOpen, checked));
    };
    const show = (tab) => (event) => {
      event.stopPropagation();
      onOpen(tab.id);
    };
    const tabDrawn = (tab) => {
      const isShown = tab.id === shownId;
      const mark = bottomSheetMarkOf(tab.mark);
      const markNode = markDrawnOf(mark, tab.markTone);
      const visibleLabel = hasWords(tab.label) ? tab.label : null;
      return html`<button
        key=${tab.id}
        type="button"
        id=${tabIdOf(tab)}
        class="ui-bottom-sheet-tab"
        role="tab"
        aria-selected=${String(isOpen && isShown)}
        aria-controls=${panelIdOf(tab)}
        aria-label=${spokenNameOf(tab, mark)}
        title=${hoverHintOf(mark)}
        tabindex=${isShown ? 0 : -1}
        onClick=${show(tab)}
      >
        ${tab.icon ? html`<span class="ui-bottom-sheet-tab-icon">${tab.icon}${markNode}</span>` : null}
        ${visibleLabel === null ? null : html`<span class="ui-bottom-sheet-tab-label"><span class="ui-bottom-sheet-tab-text">${visibleLabel}</span>${tab.icon ? null : markNode}</span>`}
      </button>`;
    };
    return html`<section id=${id} class=${classes('ui-bottom-sheet ui-floating', className)} aria-label=${labelText} data-open=${String(isOpen)} onKeyDown=${onKeyDown}>
      ${head ? html`<div class="ui-bottom-sheet-above">${head}</div>` : null}
      <div class="ui-bottom-sheet-head">
        <button type="button" class="ui-bottom-sheet-handle" aria-expanded=${String(isOpen)} aria-label=${isOpen ? said.hide : said.show} onClick=${toggle}></button>
      </div>
      ${checked.map((tab) => html`<div key=${tab.id} id=${panelIdOf(tab)} class="ui-bottom-sheet-body" role="tabpanel" aria-labelledby=${tabIdOf(tab)} hidden=${!isOpen || tab.id !== shownId}>${tab.content}</div>`)}
      <div class="ui-bottom-sheet-tabs" role="tablist" aria-label=${labelText} onKeyDown=${onTabsKey}>${checked.map(tabDrawn)}</div>
    </section>`;
  };

  // The panel's top corners are rounded and its shadow rises from it; no line parts its tabs from its panel. A hidden
  // panel is its handle row and its tabs, about two fingers high. The handle fills its row, so its mark stands in the
  // middle of the panel and the whole row takes a press. The page's controls stand a gap above the top edge, over the
  // content; only the controls themselves take a press there, so the content between them stays in reach.
  css(`
    .ui-bottom-sheet {
      position: relative; display: flex; flex-direction: column; max-height: var(--ui-sheet-most); min-height: 0; pointer-events: auto;
      color: var(--ink); background: var(--ui-float-floor); border-radius: var(--radius-lg) var(--radius-lg) 0 0;
      box-shadow: 0 -6px 24px rgba(0, 0, 0, .3);
      padding-bottom: env(safe-area-inset-bottom, 0px);
    }
    .ui-bottom-sheet::before { background: var(--panel); }
    .ui-bottom-sheet-head { position: relative; flex: none; min-height: var(--ui-hit); }
    .ui-bottom-sheet-above {
      position: absolute; left: var(--ui-gap); right: var(--ui-gap); bottom: calc(100% + var(--ui-gap));
      display: flex; flex-wrap: wrap-reverse; align-items: flex-end; gap: var(--ui-gap); pointer-events: none;
    }
    .ui-bottom-sheet-above > * { pointer-events: auto; }
    .ui-bottom-sheet-handle { position: absolute; inset: 0; display: grid; place-items: center; }
    .ui-bottom-sheet-handle::before { content: ''; width: 36px; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--ink) 35%, transparent); }
    .ui-bottom-sheet-body {
      flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 var(--ui-pad) var(--ui-gap);
      animation: ui-bottom-sheet-in .18s ease-out;
    }
    .ui-bottom-sheet-body[hidden] { display: none; }
    .ui-bottom-sheet-tabs {
      flex: none; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 2px;
      padding: 4px max(4px, env(safe-area-inset-right, 0px)) 4px max(4px, env(safe-area-inset-left, 0px));
    }
    .ui-bottom-sheet-tab {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-width: 0; min-height: var(--ui-hit);
      padding: 4px 2px; border-radius: var(--radius); color: var(--dim); font: 600 var(--ui-tab-size) var(--display);
      transition: color var(--ui-speed), background var(--ui-speed);
    }
    .ui-bottom-sheet-tab[aria-selected="true"] { color: var(--ink); background: color-mix(in srgb, var(--accent) 16%, transparent); }
    .ui-bottom-sheet-tab-icon { position: relative; display: inline-flex; }
    .ui-bottom-sheet-tab-label { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; min-width: 0; }
    .ui-bottom-sheet-tab-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ui-bottom-sheet-mark {
      position: absolute; top: -4px; left: calc(100% - 8px); min-width: 16px; height: 16px; padding: 0 3px; border-radius: 8px;
      background: var(--accent); color: var(--accent-ink); font: 700 var(--ui-chip-size) / 16px var(--body); text-align: center;
      white-space: nowrap;
    }
    .ui-bottom-sheet-mark[data-kind="word"] {
      top: -2px; left: calc(100% - 7px); min-width: 0; width: 8px; height: 8px; padding: 0; border-radius: 50%;
    }
    .ui-bottom-sheet-tab-label > .ui-bottom-sheet-mark { position: static; display: inline-block; flex: none; margin: 0; }
    .ui-bottom-sheet-mark[data-tone="good"] { background: var(--ui-good); }
    .ui-bottom-sheet-mark[data-tone="bad"] { background: var(--hot); }
    @keyframes ui-bottom-sheet-in { from { opacity: 0; transform: translateY(8px); } }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { BottomSheet, BOTTOM_SHEET_WORDS });
})();
