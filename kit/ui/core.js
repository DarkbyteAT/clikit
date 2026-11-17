/**
 * Kit ui core: the foundation every component in kit/ui/ stands on.
 *
 * Owns:  the template tag (`Kit.ui.html`, htm bound to Preact), reactive state (`signal`, `computed`, `effect`,
 *        `batch`, straight from @preact/signals; `useSignal`, `useComputed`, `useRef`, `useEffect` for component
 *        authors), `bind` (a Kit model in, a signal out), `mount` (a view into the
 *        page, with a dispose handle), the one stylesheet the components share (`css`), the base rules every
 *        component stands on (the `--ui-*` tokens, box sizing, the reset of a native button, the text of a
 *        mounted view), and small helpers (`read`, `classes`, `uid`).
 * Does not own: any component (one file per concern beside this one), the theme tokens (kit/theme.js, whose
 *        defaults this file has put on the page before its own rules), the page's own text, background and
 *        buttons (a page's rule always beats a base rule here), or the legacy HUD calls (kit/ui.js, which now
 *        leans on these pieces).
 *
 * Why Preact + htm + signals: see "UI components" in DECISIONS.md. In short: templates with no build step, the
 * same component functions work under JSX later, and a signal read in a template updates only the text node or
 * attribute that reads it, so a HUD bound to game state costs O(values that changed) per frame, not a re-render.
 *
 * A component is a plain function from props to a template. Any prop may be a plain value or a signal:
 *
 *   const { html, signal, mount, Meter } = Kit.ui;
 *   const heat = signal(0.2);
 *   mount(html`<${Meter} label="Heat" value=${heat} />`, ctx.ui.el('div'));
 *   heat.value = 0.8;        // the bar moves; nothing else is touched
 *
 * Needs the DOM; exercised by tools/test-ui.js (in a browser) and the component gallery (Kit.play('gallery')).
 *
 * @layer presentation
 * @needs core theme ui ui/logic
 * @page reads the component libraries off window as it loads, and puts the shared stylesheet in the document
 * @libraries preact preactHooks htm preactSignals
 */
(() => {
  const STYLE_ID = 'kit-ui-css';
  /**
   * Tokens only the component library reads. A game overrides them like any theme token (`theme.tokens`).
   * @type {Record<string, string>}
   */
  const UI_TOKEN_DEFAULTS = {
    '--ui-hit': '44px', // smallest size of anything a finger presses
    '--ui-gap': '8px', // space between siblings in a stack, cluster, list or grid
    '--ui-pad': '12px', // inner padding of surfaces
    '--ui-fade': '28px', // length of the fade at a scroll pane's edge when more content lies beyond it
    '--ui-good': '#7ddc8a', // success and "on" states
    '--ui-fill': '#6ea8ff', // default fill of meters and progress bars
    '--ui-speed': '0.16s', // duration of state transitions; 0s under reduced motion
    '--ui-title-size': '15px', // the first line of a banner and the summary line of a disclosure
    '--ui-detail-size': '13px', // the second line of a banner
    '--ui-panel-size': '14px', // the text of a disclosure's panel and of a popover
    '--ui-note-size': '12px', // the line of help, error or count under a field
    '--ui-button-size': '15px', // the label of a button
    '--ui-tab-size': '14px', // the label of a tab
    '--ui-heading-size': '22px', // the title of a dialog or sheet
    '--ui-subtitle-size': '17px', // the title line of a card and of an empty state
  };

  const libraries = { preact: window.preact, preactHooks: window.preactHooks, htm: window.htm, preactSignals: window.preactSignals };
  const missing = Object.keys(libraries).filter((name) => !libraries[name]);
  if (missing.length) {
    // The legacy HUD and the shell-built menu keep working without the library; say why the rest is absent.
    console.warn(`Kit.ui components are unavailable: ${missing.join(', ')} did not load. Check the script tags above kit/core.js in index.html (and the vendor swaps in tools/smoke.js).`);
    return;
  }
  const { h, render } = libraries.preact;
  /**
   * A reactive value: read and write `.value`; a template that reads it updates where it is read.
   * @template T
   * @typedef {Object} Signal
   * @property {T} value the current value; writing it tells every reader
   * @property {function(): T} peek the current value, read without subscribing
   * @property {function(function(T): void): function(): void} subscribe calls the listener now and on each change; returns the unsubscribe
   */

  // Each library function is written out as a documented constant, so a bundle's type declarations give it its
  // signature: a member assigned from a destructured name has no docstring to follow and would be typed any.

  /**
   * A signal holding `initial`.
   * @type {<T>(initial: T) => Signal<T>}
   * @example const heat = Kit.ui.signal(0.2); heat.value = 0.8;
   */
  const signal = libraries.preactSignals.signal;

  /**
   * A signal that is worked out from other signals and recomputes when they change.
   * @type {<T>(compute: () => T) => Signal<T>}
   * @example const percent = Kit.ui.computed(() => Math.round(heat.value * 100));
   */
  const computed = libraries.preactSignals.computed;

  /**
   * Runs `run` now and again whenever a signal it read changes.
   * @type {(run: () => void | (() => void)) => (() => void)}
   * @returns the function that stops it
   */
  const effect = libraries.preactSignals.effect;

  /**
   * Runs `run` and tells readers once afterwards, however many signals it wrote.
   * @type {<T>(run: () => T) => T}
   */
  const batch = libraries.preactSignals.batch;

  /**
   * Inside a component: a signal that lives as long as the component does.
   * @type {<T>(initial: T) => Signal<T>}
   */
  const useSignal = libraries.preactSignals.useSignal;

  /**
   * Inside a component: a signal worked out from others, kept for the component's life.
   * @type {<T>(compute: () => T) => Signal<T>}
   */
  const useComputed = libraries.preactSignals.useComputed;

  /**
   * Inside a component: a box that keeps its `current` across renders and does not re-render when it changes.
   * A box made empty (`useRef(null)`) holds whatever is put in it later, an element included: `null` says nothing
   * of what it will hold, so the type is not read off it. A box said to hold something (`useRef<HTMLElement>(null)`
   * in TypeScript) may be empty: its `current` is that or null.
   * @type {<T = any>(initial?: NoInfer<T> | null) => {current: T | null}}
   * @example const pane = Kit.ui.useRef(null);
   */
  const useRef = libraries.preactHooks.useRef;

  /**
   * Inside a component: runs `run` after a render when a value of `dependencies` changed (every render when
   * they are left out); what `run` returns is called before the next run and when the component leaves.
   * @type {(run: () => void | (() => void), dependencies?: readonly unknown[]) => void}
   */
  const useEffect = libraries.preactHooks.useEffect;

  /**
   * The template tag: HTML-like markup in, Preact nodes out. Values are escaped (text is never parsed as HTML);
   * `<${Component} prop=${value} />` renders a component; a signal in a text or attribute position stays live.
   * @example html`<button class="ui-button" onClick=${save}>Save ${count}</button>`
   */
  const html = libraries.htm.bind(h);

  /** Is this a signal (or computed)? */
  const isSignal = (value) => Boolean(value) && typeof value === 'object' && typeof value.peek === 'function';

  /**
   * The current value of a prop that may be a plain value or a signal. Reading a signal inside a component
   * subscribes that component, so it re-renders when the signal changes.
   * @param {*} value
   * @returns {*}
   */
  const read = (value) => (isSignal(value) ? value.value : value);

  /**
   * A signal that follows a Kit model: it recomputes whenever the model announces a change.
   * @param {{on: function(function(): void): *}} model anything with `on(listener)` (Kit.wallet, Kit.upgrades, Kit.goals, Kit.inventory ...)
   * @param {function(Object): *} select what to read from the model; runs once now and once per change
   * @returns {Object} a read-only signal of `select(model)`
   * @example const coins = Kit.ui.bind(wallet, (wallet) => wallet.get()); html`<${Stat} label="Coins" value=${coins} />`
   */
  const bind = (model, select) => {
    if (!model || typeof model.on !== 'function') throw new Error('Kit.ui.bind: the first argument must be a Kit model with on(listener), e.g. Kit.ui.bind(wallet, (wallet) => wallet.get()).');
    const state = signal(select(model));
    model.on(() => (state.value = select(model)));
    return computed(() => state.value);
  };

  /**
   * Space-separated class names from strings and `{ name: condition }` maps; falsy entries are dropped.
   * @example classes('ui-button', { 'is-busy': busy }, props.class) // 'ui-button is-busy primary'
   */
  const classes = (...parts) =>
    parts
      .flatMap((part) => (part && typeof part === 'object' ? Object.keys(part).filter((name) => part[name]) : part ? [part] : []))
      .join(' ');

  let nextId = 0;
  /** A page-unique element id, for wiring labels, tabs and popovers to what they describe. */
  const uid = (prefix = 'ui') => `${prefix}-${++nextId}`;

  /**
   * The shared <style> element; each component file appends its rules once, when it loads. Making it also puts
   * the theme's token defaults on the page, so every token a component reads has a value before any rule reads it.
   */
  const styleElement = () => {
    const existing = document.getElementById(STYLE_ID);
    if (existing) return existing;
    Kit.theme.installDefaults();
    const created = document.createElement('style');
    created.id = STYLE_ID;
    // Reduced motion: state changes still happen, they just do not animate. That rule is a plain `:root`, so it
    // beats the default of --ui-speed, which (like every default) has no specificity and yields to the page.
    created.textContent = `${Kit.theme.defaultsCss(UI_TOKEN_DEFAULTS)}\n@media (prefers-reduced-motion: reduce) { :root { --ui-speed: 0s; } [class^="ui-"], [class*=" ui-"] { animation: none !important; scroll-behavior: auto !important; } }\n`;
    document.head.appendChild(created);
    return created;
  };

  /**
   * Adds a component's rules to the library stylesheet. Called once per component file at load. The stylesheet
   * already holds the token defaults and the base rules (a native button inside a component or a mounted view
   * has no browser box, inherits its font and colour, and shows the accent focus ring), so a component states
   * only what is its own.
   * @param {string} rules plain CSS; read colours, type and shape from the theme tokens so every skin restyles it
   * @param {{lowSpecificity?: boolean}} [options] `lowSpecificity`: every selector goes inside `:where()` behind `html body` (the weight of
   *   two element names), so one class of the importing page beats the rule and a page's bare element rule does not (see "Restyling a component" in kit/README.md); the rules keep their order
   * @example css('.shop-card { padding: var(--ui-pad); }', { lowSpecificity: true }); // a page's `.my-card { padding: 0 }` wins
   */
  const css = (rules, { lowSpecificity = false } = {}) => {
    styleElement().append((lowSpecificity ? Kit.uiLogic.lowSpecificityCss(rules) : rules) + '\n');
  };

  /**
   * Renders a view into the page and returns a handle to remove it. The view gets its own host element (laid out
   * as if it were not there), so several mounts can share one parent.
   * @param {*} view a template (`html\`...\``)
   * @param {Element} parent where the host is appended
   * @returns {{el: HTMLElement, dispose: function(): void}} `el` is the host; `dispose` unmounts the view and removes it
   * @example const gauge = Kit.ui.mount(html`<${Meter} value=${heat} />`, document.getElementById('hud-layer')); gauge.dispose();
   */
  const mount = (view, parent) => {
    if (!(parent instanceof Element)) throw new Error('Kit.ui.mount: the second argument must be the element to render into, e.g. Kit.ui.mount(view, ctx.ui.el("div")).');
    const host = document.createElement('div');
    host.className = 'ui-host';
    parent.appendChild(host);
    render(view, host);
    return {
      el: host,
      dispose() {
        render(null, host);
        host.remove();
      },
    };
  };

  /** The element `mount` renders a view into: where a tree of components starts, and so where its inherited text is set. */
  const MOUNT_HOST_SELECTOR = '.ui-host';
  /**
   * Every native <button> the library draws or holds: one that is itself a component (`ui-button`, a pressable
   * `ui-card`), and one inside a component or inside anything `mount` rendered (a tab, a control another kit file
   * builds from its own classes, a button a caller put in a panel). A button elsewhere on the page is never matched.
   */
  const KIT_BUTTON_SELECTORS = ['button[class^="ui-"]', 'button[class*=" ui-"]', '[class^="ui-"] button', '[class*=" ui-"] button'];
  /**
   * The rules every component stands on. The button reset undoes the browser's own look and loses to every other
   * rule (see `Kit.theme.buttonResetCss`), so a component's rule or the page's always wins. The base text gives a
   * mounted view the theme's ink and body face where a component sets none (see `Kit.theme.baseTextCss`).
   */
  const BASE_RULES = `
    .ui-host { display: contents; }
    ${Kit.theme.baseTextCss([MOUNT_HOST_SELECTOR])}
    [class^="ui-"], [class*=" ui-"] { box-sizing: border-box; }
    ${Kit.theme.buttonResetCss(KIT_BUTTON_SELECTORS)}
    .ui-label { font: 600 11px var(--body); letter-spacing: var(--label-spacing); text-transform: var(--label-case); color: var(--dim); }
    .ui-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `;
  css(BASE_RULES);

  // Preact's own `h` is deliberately not exported: `Kit.ui.h(tag, className, text)` is the legacy element builder (kit/ui.js).
  Object.assign(Kit.ui, { html, signal, computed, effect, batch, useSignal, useComputed, useRef, useEffect, isSignal, read, bind, classes, uid, css, mount, UI_TOKEN_DEFAULTS });
})();
