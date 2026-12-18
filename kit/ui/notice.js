/**
 * Kit ui notice: telling the player something without stopping them.
 *
 * Owns:  `Kit.ui.Banner` (one banner drawn where the caller puts it, in the flow of the page), the toast queue (`Kit.ui.notify`: short messages that stack, a few at a time, and leave by themselves)
 *        and the banner queue (`Kit.ui.announce`: one message at a time across the top that stays until it is
 *        dismissed or acted on, the next one following it). Both are live regions, so screen readers speak them.
 *        The queues draw over the whole window; a page whose content a fixed layer would cover (a phone) uses `Banner`.
 * Does not own: the legacy centred callout `ui.toast` (kit/ui.js, an animation themed per game) or modal
 *        results (`ui.banner`). The queue's rules are pure (kit/ui/logic.js) and unit-tested.
 *
 * @layer presentation
 * @needs core ui ui/logic ui/parts-logic ui/core ui/icon ui/button
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, css, signal, mount, classes, Button, Icon } = Kit.ui;
  const { createQueue, enqueue, dismiss } = Kit.uiLogic;
  /** Toasts on screen at once; more than this wait their turn, so a burst never covers the play area. */
  const MAX_TOASTS = 3;
  const DEFAULT_TOAST_MS = 2600;
  /** The word on a banner's dismiss button until the caller gives its own (a product in another language, or another voice). */
  const DEFAULT_DISMISS_LABEL = 'Dismiss';
  /**
   * Each tone's sign, drawn on the icon's 24-unit square before the words: a cross in a ring for a refusal, a triangle with
   * a mark for a warning, a tick for good news. Shapes, not only colours, so a reader who cannot tell red from amber still
   * can tell the tones apart. A caller's own icon replaces it.
   */
  const TONE_SIGNS = Object.freeze({
    bad: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9 9l6 6M15 9l-6 6',
    warn: 'M12 3L2 20h20L12 3zM12 10v4.5M12 17.5v.5',
    good: 'M5 12l5 5L20 7',
  });
  /** How much of its tone's colour washes a toned notice's surface, percent: enough to tell at a glance, little enough that the words keep their contrast. */
  const TONE_TINT_PERCENT = 16;

  /** @param {string|undefined} tone @returns {*} the tone's sign, or null for a neutral notice */
  const signOf = (tone) => (tone in TONE_SIGNS ? html`<${Icon} path=${TONE_SIGNS[tone]} />` : null);

  const toasts = signal(createQueue(MAX_TOASTS));
  const banners = signal(createQueue(1));
  let nextNoticeId = 0;
  let mounted = null;

  const dismissToast = (id) => (toasts.value = dismiss(toasts.value, id));
  const dismissBanner = (id) => (banners.value = dismiss(banners.value, id));

  /** One toast; its timer starts when it reaches the screen, not when it was queued. */
  const Toast = ({ notice }) => {
    Kit.ui.useEffect(() => {
      const timer = setTimeout(() => dismissToast(notice.id), notice.ms);
      return () => clearTimeout(timer);
    }, [notice.id]);
    const sign = notice.tone ? signOf(notice.tone) : null;
    return html`<div class="ui-toast" data-tone=${notice.tone}>${sign ? html`<span class="ui-banner-icon" aria-hidden="true">${sign}</span>` : null}${notice.text}</div>`;
  };

  /**
   * The words of a banner. Cut to `mostLines`, they carry the whole of themselves as a title for a pointer and take a
   * tap or the Tab key, and while they hold the focus they are shown whole: a title is never shown to a finger.
   * @param {{title: *, text?: *, mostLines?: number}} words
   */
  const bannerWords = ({ title, text, mostLines }) => {
    if (mostLines === undefined || mostLines === null) return html`<div class="ui-banner-text"><b>${title}</b>${text ? html`<span>${text}</span>` : null}</div>`;
    const lines = Kit.uiLogic.mostLinesChecked(mostLines, 'Kit.ui.Banner');
    const whole = [title, text].filter((part) => typeof part === 'string' && part !== '').join(' ');
    return html`<div class="ui-banner-text ui-lines-cut" data-cut="true" tabindex=${0} title=${whole || undefined} style=${`--ui-most-lines: ${lines}`}><b>${title}</b>${text ? html` <span>${text}</span>` : null}</div>`;
  };

  /**
   * The one drawing of a banner, shared by `Banner` and the queue so the two cannot drift apart.
   * @param {{title: string, text?: string, mostLines?: number, tone?: string, icon?: *, action?: {label: string, onClick: function(): void}, onDismiss?: function(): void, dismissLabel?: string, actionClass?: string, dismissClass?: string, sound?: ?string, children?: *, role?: string, id?: string, class?: string}} props
   */
  const BannerBody = ({ title, text, mostLines, tone, icon, action, onDismiss, dismissLabel = DEFAULT_DISMISS_LABEL, actionClass, dismissClass, sound, children, role, id, class: className }) => {
    const shownIcon = icon || (tone ? signOf(tone) : null);
    return html`<div id=${id} class=${classes('ui-banner', className)} role=${role} data-tone=${tone}>
      ${shownIcon ? html`<span class="ui-banner-icon" aria-hidden="true">${shownIcon}</span>` : null}
      ${bannerWords({ title, text, mostLines })}
      ${action ? html`<${Button} variant="primary" class=${actionClass} sound=${sound} onClick=${action.onClick}>${action.label}<//>` : null}
      ${onDismiss ? html`<${Button} variant="quiet" class=${dismissClass} sound=${sound} onClick=${onDismiss}>${dismissLabel}<//>` : null}
      ${children}
    </div>`;
  };

  /** A queued banner: it leaves the queue when dismissed or acted on. */
  const BannerView = ({ notice }) =>
    html`<${BannerBody}
      title=${notice.title}
      text=${notice.text}
      tone=${notice.tone}
      dismissLabel=${notice.dismissLabel}
      action=${notice.action && {
        label: notice.action.label,
        onClick: () => {
          dismissBanner(notice.id);
          notice.action.onClick();
        },
      }}
      onDismiss=${() => dismissBanner(notice.id)}
    />`;

  /**
   * A banner drawn where you put it: in the flow of the page, at the width of its container, never over other
   * content. It is a live region (spoken when it appears), and stays until you stop drawing it. A "bad" banner interrupts
   * what is being read out unless you say `urgency="polite"`; any other banner waits its turn unless you say `urgency="assertive"`.
   * @param {Object} props
   * @param {string} props.title the first line
   * @param {string} [props.text] a second line of detail
   * @param {number} [props.mostLines] cut the words to this many lines with an ellipsis, for a banner floating over
   *   something on a small screen; the whole words stay a tap away (they take the focus and show whole) and are the
   *   title for a pointer. Left out, the words are never cut
   * @param {'good'|'warn'|'bad'} [props.tone] tints the surface with the tone's colour and leads with its sign (a cross in a
   *   ring, a triangle, a tick), so the tones differ in shape as well as colour; leave out for a neutral banner
   * @param {'polite'|'assertive'} [props.urgency] how hard it is read out, apart from how it looks: `assertive` interrupts (role alert), `polite` waits (role status). Left out it follows the tone, so a "bad" banner is assertive and the others polite
   * @param {*} [props.icon] drawn before the text in place of the tone's sign, as decoration only (hidden from assistive
   *   technology): put the meaning in the title
   * @param {{label: string, onClick: function(): void}} [props.action] a button on the banner
   * @param {function(): void} [props.onDismiss] shows a dismiss button that calls this; you stop drawing the banner
   * @param {string} [props.dismissLabel='Dismiss'] the word on that button
   * @param {string} [props.actionClass] extra CSS classes on the action button
   * @param {string} [props.dismissClass] extra CSS classes on the dismiss button
   * @param {?string} [props.sound] the Kit.sfx name both buttons play on a press (the Button's own when left out); null for silence
   * @param {*} [props.children] drawn after the text and the two buttons: pass your own controls here, and leave out `action` and `onDismiss`, to replace the kit's buttons with yours
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @example html`<${Banner} tone="bad" title="That move was refused" text=${reason} onDismiss=${() => (refusal.value = null)} />`
   * @example html`<${Banner} tone="warn" urgency="polite" icon=${hourglass} title="The game master paused"><button class="mine" onClick=${go}>Go</button><//>`
   */
  const Banner = ({ tone, urgency, ...rest }) => BannerBody({ tone, role: Kit.uiLogic.bannerRole(tone, urgency), ...rest });

  /** The two regions; mounted once, on first use, at the end of <body>. */
  const Notices = () =>
    html`<div class="ui-notices">
      <div class="ui-banners" role="status" aria-live="polite">${banners.value.showing.map((notice) => html`<${BannerView} key=${notice.id} notice=${notice} />`)}</div>
      <div class="ui-toasts" role="status" aria-live="polite">${toasts.value.showing.map((notice) => html`<${Toast} key=${notice.id} notice=${notice} />`)}</div>
    </div>`;

  const ensureMounted = () => {
    if (!mounted) mounted = mount(html`<${Notices} />`, document.body);
  };

  /**
   * Shows a toast: a short message that leaves by itself. Bursts queue (three on screen at a time).
   * @param {string} text
   * @param {{tone?: 'good'|'warn'|'bad', ms?: number}} [options] `ms`: how long it stays once shown, milliseconds
   * @returns {function(): void} dismiss it early (also works while it is still waiting)
   * @example Kit.ui.notify('Saved'); Kit.ui.notify('Out of bait', { tone: 'warn' });
   */
  const notify = (text, { tone, ms = DEFAULT_TOAST_MS } = {}) => {
    ensureMounted();
    const id = ++nextNoticeId;
    toasts.value = enqueue(toasts.value, { id, text: String(text), tone, ms });
    return () => dismissToast(id);
  };

  /**
   * Shows a banner across the top that stays until dismissed. One at a time; later ones follow in order.
   * @param {{title: string, text?: string, tone?: 'good'|'warn'|'bad', action?: {label: string, onClick: function(): void}, dismissLabel?: string}} spec `dismissLabel`: the word on the dismiss button (default "Dismiss")
   * @returns {function(): void} dismiss it
   * @example Kit.ui.announce({ title: 'Table closed', text: 'The host left.', action: { label: 'Rejoin', onClick: rejoin } });
   */
  const announce = ({ title, text, tone, action, dismissLabel }) => {
    ensureMounted();
    const id = ++nextNoticeId;
    banners.value = enqueue(banners.value, { id, title, text, tone, action, dismissLabel });
    return () => dismissBanner(id);
  };

  /** Drops every toast and banner, shown or waiting (the HUD's dispose() calls this when a game ends). */
  const clearNotices = () => {
    toasts.value = createQueue(MAX_TOASTS);
    banners.value = createQueue(1);
  };

  css(`
    .ui-notices { position: fixed; inset: 0; z-index: 4; pointer-events: none; display: flex; flex-direction: column; justify-content: space-between; align-items: center;
      padding-block: calc(env(safe-area-inset-top, 0px) + 56px) calc(env(safe-area-inset-bottom, 0px) + 96px);
      padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
    .ui-banners, .ui-toasts { display: flex; flex-direction: column; align-items: center; gap: 6px; width: min(460px, 100%); }
    .ui-toast, .ui-banner { color: var(--ink); background: var(--panel); border: var(--border) solid var(--line); box-shadow: var(--shadow); backdrop-filter: blur(var(--blur)); animation: ui-notice-in .18s ease-out; }
    .ui-toast { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 999px; font: 600 14px var(--body); max-width: 100%; }
    .ui-banner { pointer-events: auto; width: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: var(--ui-gap); padding: 8px var(--ui-pad); border-radius: var(--radius-lg); }
    .ui-banner-icon { flex: none; display: inline-flex; align-items: center; color: var(--ui-tone, currentColor); }
    .ui-banner-text { flex: 1 1 160px; display: flex; flex-direction: column; min-width: 0; }
    .ui-banner-text b { font: 700 var(--ui-title-size) var(--display); }
    .ui-banner-text span { font-size: var(--ui-detail-size); color: var(--dim); }
    .ui-banner-text[data-cut="true"] { display: -webkit-box; border-radius: var(--radius); }
    .ui-banner-text[data-cut="true"]:focus { display: flex; -webkit-line-clamp: none; outline: 2px solid var(--accent); outline-offset: 2px; }
    .ui-banner-text[data-cut="true"]:focus:not(:focus-visible) { outline: none; }
    [data-tone="good"].ui-toast, [data-tone="good"].ui-banner { --ui-tone: var(--ui-good); }
    [data-tone="warn"].ui-toast, [data-tone="warn"].ui-banner { --ui-tone: var(--accent); }
    [data-tone="bad"].ui-toast, [data-tone="bad"].ui-banner { --ui-tone: var(--hot); }
    /* A tone washes the surface rather than drawing a bright edge: the wash is a gradient of one colour laid over the panel,
       so it works whatever the panel is (a colour, a gradient, glass). The edge stays the quiet line every banner has. */
    [data-tone].ui-toast, [data-tone].ui-banner { background: linear-gradient(color-mix(in srgb, var(--ui-tone, transparent) ${TONE_TINT_PERCENT}%, transparent) 0 0), var(--panel); }
    @keyframes ui-notice-in { from { opacity: 0; transform: translateY(8px); } }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Banner, notify, announce, clearNotices });
})();
