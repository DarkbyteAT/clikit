/**
 * Kit ui core: the foundation every component in kit/ui/ stands on.
 *
 * Owns:  the element maker (`createElement`, Preact's own `h`), the fragment (`Fragment`), the hooks (Preact's
 *        `useState`, `useReducer`, `useEffect`, `useLayoutEffect`, `useRef`, `useImperativeHandle`, `useMemo`,
 *        `useCallback`, `useContext`, `useDebugValue`, `useId`, `useErrorBoundary`, and signals' `useSignal`,
 *        `useComputed`), the template tag (`Kit.ui.html`, htm bound to Preact), reactive state (`signal`,
 *        `computed`, `effect`, `batch`, straight from @preact/signals), `bind` (a Kit model in, a signal out),
 *        `mount` (a view into the page, with a dispose handle), the reader of what a view drew (`readView`),
 *        the one stylesheet the components share (`css`), the base rules every component stands on (the
 *        `--ui-*` tokens, box sizing, the reset of a native button, the text of a mounted view), and small
 *        helpers (`read`, `useKeptValue`, `classes`, `uid`).
 * Does not own: any component (one file per concern beside this one), the theme tokens (kit/theme.js, whose
 *        defaults this file has put on the page before its own rules), the page's own text, background and
 *        buttons (a page's rule always beats a base rule here), the legacy element builder `Kit.ui.h`, or the
 *        legacy HUD calls (kit/ui.js, which now leans on these pieces).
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
 * Loads where there is no page when the component libraries are given: a page loads their scripts before this
 * file, and a Node test puts their globals on its global object (where a bundle takes them from). The shared
 * stylesheet and the mounted views need a document; a component can be called and its nodes read without one.
 * Exercised by tools/test-ui.js (in a browser), tools/test-kit.js and tools/test-modules.js.
 *
 * @layer presentation
 * @needs core theme ui ui/logic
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
    '--ui-icon-size': '18px', // width and height of an icon beside text
    '--ui-icon-stroke': '2', // line width in the icon's 24-unit square
    '--ui-keycap-size': '11px', // the label of a key cap
    '--ui-chip-size': '12px', // the label of a chip
    '--ui-tab-size': '14px', // the label of a tab
    '--ui-heading-size': '22px', // the title of a dialog or sheet
    '--ui-subtitle-size': '17px', // the title line of a card and of an empty state
    '--ui-menu-width': '12rem', // the least width of a context menu, so short verbs do not leave a sliver
    '--ui-menu-width-most': '20rem', // the most width of a context menu: wider rows mean a sentence, which belongs elsewhere
    // The theme's text and surface colours swapped: a bubble stands apart from every panel and from the map under it, in any skin.
    '--ui-bubble-surface': 'var(--ink)', // the surface of a speech bubble
    '--ui-bubble-ink': 'var(--panel)', // the words of a speech bubble
    '--ui-bubble-width': 'min(16rem, 70cqi)', // the most width of a bubble: 16rem, and never more than 70 in 100 of the nearest size container (the window where there is none)
    '--ui-bubble-size': '1rem', // the words of a bubble: the page's body size, never smaller
    '--ui-window-width': '22rem', // the width of a floating window: a column of rows and fields, never wider than where it stands
    // Opaque, so a menu or a window over the board shows nothing of what is under it; the default panel's own colour.
    '--ui-float-floor': 'rgb(13, 18, 40)', // the solid ground under a surface that floats over the page (a menu, a window, a bottom panel, a popover); its panel is drawn over it
    '--ui-sheet-most': '55dvh', // the most height of a phone's bottom panel, open: the content above it keeps nearly half the screen
  };

  const libraries = { preact: window.preact, preactHooks: window.preactHooks, htm: window.htm, preactSignals: window.preactSignals };
  const missing = Object.keys(libraries).filter((name) => !libraries[name]);
  if (missing.length) {
    // In a page a missing library script is a setup fault worth saying. Where there is no page, the interface is
    // simply not defined: a Node test gives the libraries before loading, and the legacy HUD still works without.
    if (typeof document !== 'undefined') console.warn(`Kit.ui components are unavailable: ${missing.join(', ')} did not load. Check the script tags above kit/core.js in index.html (and the vendor swaps in tools/smoke.js).`);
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
   * Inside a component: a value and the setter that re-renders the component when it is called.
   * @type {<T = any>(initial?: T | (() => T)) => [T, (value: T | ((previous: T) => T)) => void]}
   */
  const useState = libraries.preactHooks.useState;

  /**
   * Inside a component: state from a reducer function, and the dispatch that calls the reducer.
   * @type {<S = any, A = any>(reducer: (state: S, action: A) => S, initial: any, init?: (argument: any) => S) => [S, (action: A) => void]}
   */
  const useReducer = libraries.preactHooks.useReducer;

  /**
   * Inside a component: like `useEffect`, run before the page paints.
   * @type {(run: () => void | (() => void), dependencies?: readonly unknown[]) => void}
   */
  const useLayoutEffect = libraries.preactHooks.useLayoutEffect;

  /**
   * Inside a component: sets what a parent's `ref` to it holds to what `create` returns, again when a dependency changes.
   * @type {(ref: any, create: () => any, dependencies?: readonly unknown[]) => void}
   */
  const useImperativeHandle = libraries.preactHooks.useImperativeHandle;

  /**
   * Inside a component: the value `factory` returns, worked out again only when a dependency changes.
   * @type {<T>(factory: () => T, dependencies?: readonly unknown[]) => T}
   */
  const useMemo = libraries.preactHooks.useMemo;

  /**
   * Inside a component: the same function kept until a dependency changes.
   * @type {<T extends Function>(callback: T, dependencies: readonly unknown[]) => T}
   */
  const useCallback = libraries.preactHooks.useCallback;

  /**
   * Inside a component: the nearest value a provider of `context` gives.
   * @type {(context: any) => any}
   */
  const useContext = libraries.preactHooks.useContext;

  /**
   * Inside a component: a value shown in a developer tool, optionally worked out by `format`.
   * @type {(value: any, format?: (value: any) => any) => void}
   */
  const useDebugValue = libraries.preactHooks.useDebugValue;

  /**
   * Inside a component: an id that stays the same for the component and differs from every other component's.
   * @type {() => string}
   */
  const useId = libraries.preactHooks.useId;

  /**
   * Inside a component: catches an error thrown below it, as `[error, reset]`.
   * @type {(handler?: (error: any, reset: () => void) => any) => [any, () => void]}
   */
  const useErrorBoundary = libraries.preactHooks.useErrorBoundary;

  /**
   * The element maker: Preact's own `h`. A JSX file takes it as its factory (`jsxFactory: "Kit.ui.createElement"`);
   * `Kit.ui.h` stays the legacy element builder in kit/ui.js.
   * @type {function(...*): *}
   * @example const view = Kit.ui.createElement(Button, { label: 'Save' }, 'Save');
   */
  const createElement = libraries.preact.h;

  /**
   * Preact's fragment: groups children with no wrapper element, for JSX fragments
   * (`jsxFragmentFactory: "Kit.ui.Fragment"`).
   * @type {*}
   */
  const Fragment = libraries.preact.Fragment;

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

  /** The plain prop last followed, so a prop that arrives as a different value replaces a kept copy at once. */
  const UNFOLLOWED_PROP = Object.freeze({});

  /**
   * The value and setter a control uses when its prop may be a plain value or a signal. A signal is the caller's
   * own copy, read and written directly. A plain prop is followed during the same drawing, before any rule checks
   * it against new choices; a redraw handing the same plain prop keeps what the person chose. Writing redraws.
   * @param {*} prop the plain value or signal (`value`, `selected`, `open` ...)
   * @param {function(*): *} [normalise] applied to a plain prop before it is kept
   * @returns {[*, function(*): void]} `[value, setValue]`
   * @complexity O(1) time and space, plus normalise
   * @example
   * const [chosen, setChosen] = useKeptValue(value);
   * // setChosen(id) writes the caller's signal, or keeps id and redraws
   */
  const useKeptValue = (prop, normalise = (plain) => plain) => {
    const [, redraw] = useState(0);
    const followed = useRef(prop);
    const kept = useRef(isSignal(prop) ? undefined : normalise(prop));
    if (isSignal(prop)) {
      followed.current = UNFOLLOWED_PROP;
      return [read(prop), (next) => (prop.value = next)];
    }
    const next = Kit.uiLogic.followedValueOf({ value: kept.current, followed: followed.current }, prop, normalise);
    kept.current = next.value;
    followed.current = next.followed;
    return [
      kept.current,
      (value) => {
        kept.current = value;
        redraw((count) => count + 1);
      },
    ];
  };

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
   * @typedef {Object} ViewReader
   * @property {string} text every string and number in the tree's props and children, in order
   * @property {function(Function): Array<Object>} propsOf the props each use of the named component was given, in order
   * @property {function(string): Array<*>} attributesOf the values under one attribute or prop name, in order
   */

  /** Is this one Preact node? */
  const isVNode = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && typeof value.type !== 'undefined' && value.props !== null && typeof value.props === 'object';

  /**
   * A reader of what a view drew, over real Preact nodes: all the words, the props a component was given, and the
   * values under an attribute or prop name. It walks the tree without a page and without calling a component, so
   * a view holding a kit component can be read where there is no document. Strings and numbers in props and
   * children are its text, in order; a component use keeps its props and its children; a key or ref, which
   * Preact keeps beside the props, is read as the prop named `key` or `ref`; a fragment is read through like any
   * other node.
   * @param {*} view a node from `createElement`, `html` or JSX, or a list of them
   * @returns {ViewReader}
   * @complexity O(nodes + prop values) time and space once; each reading filters the nodes collected
   * @example
   * const drawn = Kit.ui.readView(Button({ variant: 'primary', children: 'Save' }));
   * drawn.text.includes('Save');            // true
   * drawn.attributesOf('data-variant');     // ['primary']
   * Kit.ui.readView(view).propsOf(Button);  // [{ variant: 'primary', children: 'Save' }]
   */
  const readView = (view) => {
    /** @type {Object[]} */
    const nodes = [];
    /** @type {string[]} */
    const characters = [];
    const visit = (value) => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (typeof value === 'string' || typeof value === 'number') return characters.push(String(value));
      if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'function' || !isVNode(value)) return;
      nodes.push(value);
      // Preact takes `key` and `ref` out of the props object as it makes the node: old templates read them as props.
      if (typeof value.key === 'string' || typeof value.key === 'number') characters.push(String(value.key));
      Object.keys(value.props).forEach((name) => visit(value.props[name]));
    };
    visit(view);
    return {
      text: characters.join(''),
      /**
       * The props each use of `component` in the view was given, in order, with its key and ref among them.
       * @param {Function} component the component function to look for
       * @returns {Array<Object>}
       */
      propsOf: (component) => {
        if (typeof component !== 'function') throw new Error(`Kit.ui.readView: propsOf needs a component function to look for, e.g. drawn.propsOf(Button), but got ${typeof component}.`);
        return nodes.filter((node) => node.type === component).map((node) => {
          if (node.key === undefined && node.ref === undefined) return node.props;
          return { ...(node.key === undefined ? {} : { key: node.key }), ...(node.ref === undefined ? {} : { ref: node.ref }), ...node.props };
        });
      },
      /**
       * The values under one attribute or prop name, from every node that sets it, in order; `key` and `ref`
       * are read where Preact keeps them.
       * @param {string} name an attribute or prop name, e.g. 'aria-pressed'
       * @returns {Array<*>}
       */
      attributesOf: (name) => {
        if (typeof name !== 'string' || name === '') throw new Error('Kit.ui.readView: attributesOf needs the name of an attribute or prop as non-empty text, e.g. drawn.attributesOf("aria-pressed").');
        return nodes
          .filter((node) => Object.prototype.hasOwnProperty.call(node.props, name) || (name === 'key' && node.key !== undefined) || (name === 'ref' && node.ref !== undefined))
          .map((node) => (Object.prototype.hasOwnProperty.call(node.props, name) ? node.props[name] : name === 'key' ? node.key : node.ref));
      },
    };
  };

  /**
   * The shared <style> element; each component file appends its rules once, when it loads. Making it also puts
   * the theme's token defaults on the page, so every token a component reads has a value before any rule reads it.
   */
  const styleElement = () => {
    // Where there is no page (a Node test reading vnodes) there is no document to put a stylesheet in.
    if (typeof document === 'undefined') return null;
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
    const sheet = styleElement();
    if (!sheet) return;
    sheet.append((lowSpecificity ? Kit.uiLogic.lowSpecificityCss(rules) : rules) + '\n');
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
    /* Words cut to --ui-most-lines, with an ellipsis. Weightless, so a part's own rule (a cut banner shown whole on focus) wins. */
    :where(.ui-lines-cut) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: var(--ui-most-lines, 3); overflow: hidden; }
    .ui-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    /* A surface that floats over the page (a menu, a window, a bottom panel, a popover) has two grounds: its own background
       is a solid floor (--ui-float-floor) and its ::before, laid here between that floor and its content, carries its panel,
       whatever a skin makes it (a colour, a gradient, glass), so the words behind it are never read through it. Each part
       sets the two colours and positions itself. Weightless, so a part's or a page's own rule wins. */
    :where(.ui-floating) { isolation: isolate; }
    :where(.ui-floating)::before { content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none; }
  `;
  css(BASE_RULES);

  // Preact's own `h` is handed out as `createElement`: `Kit.ui.h(tag, className, text)` is the legacy element builder (kit/ui.js).
  Object.assign(Kit.ui, {
    html, createElement, Fragment,
    signal, computed, effect, batch,
    useState, useReducer, useEffect, useLayoutEffect, useRef, useImperativeHandle, useMemo, useCallback, useContext, useDebugValue, useId, useErrorBoundary,
    useSignal, useComputed, useKeptValue,
    isSignal, read, bind, classes, uid, readView, css, mount, UI_TOKEN_DEFAULTS,
  });
})();
