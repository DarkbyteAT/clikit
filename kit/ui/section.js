/**
 * Kit ui section: grouping content under a heading, a heading at any level, and one quiet line.
 *
 * Owns:  `Kit.ui.Section` (a group of content with an optional heading), `Kit.ui.Heading` (a heading at a level
 *        from 1 to 6) and `Kit.ui.Note` (a small note under something, optionally toned good, warn or bad).
 * Does not own: the heading's look beyond its token-default size and colour (a page restyles it with one class
 *        of its own), or fields (Field already draws its own hint and error).
 *
 * @layer presentation
 * @needs core ui ui/parts-logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, createElement } = Kit.ui;
  /** A group heading sits under a page title (h1) or a panel title (h2), so level 3 is the default. */
  const DEFAULT_HEADING_LEVEL = 3;

  /**
   * A heading at a chosen level. Any prop may be a signal.
   * @param {Object} props
   * @param {number|Object} [props.level=3] a whole number from 1 (the page title) to 6 (the deepest heading)
   * @param {*} [props.children] the heading's words
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when `level` is not a whole number from 1 to 6
   * @example html`<${Heading} level=${4}>Gear<//>`
   */
  const Heading = ({ level, children, class: className, id }) => {
    const given = read(level);
    const tag = Kit.uiLogic.headingTagOf(given === undefined || given === null ? DEFAULT_HEADING_LEVEL : given);
    return createElement(tag, { id, class: classes('ui-heading', className) }, children);
  };

  /**
   * A group of content with an optional heading. Any prop may be a signal.
   * @param {Object} props
   * @param {string|Object} [props.heading] the group's heading; left out for an unlabelled group
   * @param {number|Object} [props.level=3] the heading's level, when a heading is given
   * @param {*} [props.children] the group's content
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @example html`<${Section} heading="Loadout"><${Note}>One line about it.<//><//>`
   */
  const Section = ({ heading, level, children, class: className, id }) => {
    const title = read(heading);
    return html`<section id=${id} class=${classes('ui-section', className)}>
      ${title ? html`<${Heading} level=${level}>${title}<//>` : null}
      ${children}
    </section>`;
  };

  /**
   * A small note under something, optionally toned. Any prop may be a signal.
   * @param {Object} props
   * @param {'good'|'warn'|'bad'} [props.tone] semantic tone; leave out for the quiet look
   * @param {*} [props.children] the note's words
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when `tone` is not one of good, warn or bad
   * @example html`<${Note} tone="warn">Check this before saving.<//>`
   */
  const Note = ({ tone, children, class: className, id }) => {
    const checkedTone = Kit.uiLogic.toneChecked(read(tone), 'Kit.ui.Note');
    return html`<p id=${id} class=${classes('ui-note', className)} data-tone=${checkedTone}>${children}</p>`;
  };

  css(`
    .ui-section { display: flex; flex-direction: column; gap: var(--ui-gap); min-width: 0; }
    .ui-heading {
      margin: 0; font: 700 var(--ui-detail-size) var(--display); letter-spacing: var(--label-spacing);
      text-transform: var(--label-case); color: var(--dim);
    }
    .ui-note { margin: 0; font-size: var(--ui-note-size); line-height: 1.35; color: var(--dim); }
    .ui-note[data-tone="good"] { color: var(--ui-good); }
    .ui-note[data-tone="warn"] { color: var(--accent); }
    .ui-note[data-tone="bad"] { color: var(--hot); }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow each component to its docstring.
  Object.assign(Kit.ui, { Section, Heading, Note });
})();
