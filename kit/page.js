/**
 * Kit page: one game on a page of its own.
 *
 * Owns:  `Kit.page.solo(id)`: builds the elements the shell and the HUD attach to (stage, flash, floaters, stick, HUD
 *        regions, dialog host, crash notice) with the few rules that place them, and tells the shell to open that game
 *        instead of a menu. Leaving the game (`ctx.exit`) starts it afresh, because there is nowhere else to go.
 * Does not own: the game, its theme (kit/theme.js sets the tokens) or its HUD. Build the HUD from the component library
 *        (kit/ui/), which carries its own styles; the older widgets (`ui.stat`, `ui.choose`, `ui.actions` ...) are styled
 *        by the demo page's stylesheet and come up bare here.
 *
 * The page itself is then a list of script tags:
 *
 *   <script src="kit/page.js"></script>
 *   <script>Kit.page.solo('heartwood')</script>
 *   <script src="games/heartwood.js"></script>
 *   <script src="kit/shell.js"></script>
 */
(() => {
  const STYLE = `
    html, body { height: 100%; margin: 0; }
    body { overflow: hidden; overscroll-behavior: none; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; }
    [hidden] { display: none !important; }
    button { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; touch-action: manipulation; }
    :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    #stage { position: fixed; inset: 0; width: 100%; height: 100%; display: block; touch-action: none; }
    #flash, #floaters { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
    #flash { opacity: 0; }
    #hud { position: fixed; inset: 0; pointer-events: none; }
    #hud-top, #menu { display: none; }
    #stick { position: fixed; left: -56px; top: -56px; width: 112px; height: 112px; border-radius: 50%; border: 2px solid var(--line); pointer-events: none; }
    #stick i { position: absolute; left: 34px; top: 34px; width: 44px; height: 44px; border-radius: 50%; background: var(--line); }
    #crash { position: fixed; inset: auto 16px 16px; padding: 12px 16px; border-radius: 12px; background: #4a1220; color: #fff; font: 600 16px system-ui, sans-serif; z-index: 5; }
  `;
  /** The elements the shell and ctx.ui look up by id. The menu's parts are here, never shown, so the shell needs no second path. */
  const MARKUP = `
    <canvas id="stage"></canvas><div id="flash"></div><div id="floaters"></div><div id="stick" hidden><i></i></div>
    <div id="hud"><div id="hud-top"><button id="back" type="button"></button><button id="restart" type="button"></button><span id="game-name"></span><div id="stats"></div></div>
    <div id="hud-layer"></div><div id="actions"></div></div>
    <div id="menu"><div id="cards"></div><button id="mute" type="button"></button></div>
    <dialog id="modal" hidden></dialog><div id="crash" role="alert" hidden></div>`;

  Kit.page = {
    /** The id of the one game this page shows, or null on a page with a menu. @type {?string} */
    soloId: null,
    /**
     * Makes this page the home of one game. Call it in the body, before the tag of kit/shell.js.
     * @param {string} id the game's registered id
     * @throws {Error} when the page already has a stage (the demo page's markup and this one do not mix)
     * @example Kit.page.solo('heartwood')
     */
    solo(id) {
      if (document.getElementById('stage')) throw new Error('Kit.page.solo: this page already has a #stage. Use it on a page with no kit markup, once.');
      Kit.page.soloId = id;
      const style = document.createElement('style');
      style.textContent = STYLE;
      document.head.appendChild(style);
      // Fixed markup from this file; nothing a player or a save wrote goes through here.
      document.body.insertAdjacentHTML('afterbegin', MARKUP);
    },
  };
})();
