/**
 * Kit ui layout: arranging things, and saying there is nothing to arrange.
 *
 * Owns:  `Kit.ui.Stack` (a column that can become a row when its own container is wide enough; a container
 *        query, so it responds to the space it is given, not to the screen), `Kit.ui.Cluster` (a row that wraps),
 *        and `Kit.ui.Empty` (the empty state of a list, search or inventory, boxed or as one quiet line).
 * Does not own: scrolling (scroll.js) or surfaces (collection.js).
 *
 * @layer presentation
 * @needs core ui ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css } = Kit.ui;

  /**
   * Container widths at which a Stack turns into a row. Container queries cannot read custom properties, so the
   * breakpoints are a small named set.
   * @type {Record<string, string>}
   */
  const ROW_BREAKPOINTS = { narrow: '360px', medium: '520px', wide: '720px' };
  /** The shapes an empty state may take: a boxed state with a title, or one quiet line. */
  const EMPTY_VARIANTS = Object.freeze(['boxed', 'line']);

  /**
   * A vertical stack with even gaps. With `rowAt` it lays its children in a row once its container is that wide.
   * @param {{rowAt?: 'narrow'|'medium'|'wide', align?: string, gap?: string, class?: string, children?: *}} props
   *   `align` is a CSS align-items value; `gap` is a CSS length (default: the --ui-gap token)
   * @example html`<${Stack} rowAt="medium"><${Stat} label="Depth" value=${depth} /><${Meter} label="Air" value=${air} /><//>`
   */
  const Stack = ({ rowAt, align, gap, class: className, children }) =>
    html`<div class="ui-flow" data-row-at=${rowAt}><div class=${classes('ui-stack', className)} style=${{ alignItems: align, gap }}>${children}</div></div>`;

  /**
   * A row that wraps onto more lines when it runs out of width: tags, filters, a row of buttons.
   * @param {{justify?: string, align?: string, gap?: string, class?: string, children?: *}} props
   * @example html`<${Cluster} justify="space-between"><${Button}>Back<//><${Button} variant="primary">Next<//><//>`
   */
  const Cluster = ({ justify, align = 'center', gap, class: className, children }) =>
    html`<div class=${classes('ui-cluster', className)} style=${{ justifyContent: justify, alignItems: align, gap }}>${children}</div>`;

  /**
   * What a list shows when it has nothing in it: what would be here, and the way to get the first one; or, with
   * `variant="line"`, one quiet line for a tab or list that is simply empty. Any prop may be a signal.
   * @param {Object} props
   * @param {string} props.title what is missing; the whole line in the one-line form
   * @param {string} [props.text] one short line under the title, boxed form only
   * @param {*} [props.children] the action(s), usually one Button, boxed form only
   * @param {'boxed'|'line'} [props.variant='boxed'] `line` draws one quiet paragraph, never a box or a picture
   * @param {string} [props.class] extra CSS classes
   * @param {string} [props.id]
   * @throws when `variant` is not `boxed` or `line`
   * @example html`<${Empty} title="No fish yet" text="Cast from the pier to catch your first."><${Button} onClick=${goFish}>Go fishing<//><//>`
   * @example html`<${Empty} variant="line" title="Nothing here yet" />`
   */
  const Empty = ({ title, text, children, variant = 'boxed', class: className, id }) => {
    const shape = read(variant);
    const heading = read(title);
    if (!EMPTY_VARIANTS.includes(shape)) {
      throw new Error('Kit.ui.Empty: `variant` is ' + JSON.stringify(shape) + '; fix: pass one of ' + EMPTY_VARIANTS.join(', ') + ', or leave it out for the boxed state.');
    }
    if (shape === 'line') {
      return html`<p id=${id} class=${classes('ui-empty', className)} data-variant="line" role="status">${heading}</p>`;
    }
    const line = read(text);
    return html`<div id=${id} class=${classes('ui-empty', className)} role="status">
      <b>${heading}</b>
      ${line ? html`<p>${line}</p>` : null}
      ${children}
    </div>`;
  };

  css(`
    .ui-flow { container-type: inline-size; min-width: 0; }
    .ui-stack { display: flex; flex-direction: column; gap: var(--ui-gap); min-width: 0; }
    .ui-stack > * { min-width: 0; }
    ${Object.entries(ROW_BREAKPOINTS)
      .map(([name, width]) => `@container (min-width: ${width}) { .ui-flow[data-row-at="${name}"] > .ui-stack { flex-direction: row; } .ui-flow[data-row-at="${name}"] > .ui-stack > * { flex: 1 1 0; } }`)
      .join('\n    ')}
    .ui-cluster { display: flex; flex-wrap: wrap; gap: var(--ui-gap); min-width: 0; }
    .ui-empty {
      display: flex; flex-direction: column; align-items: center; gap: var(--ui-gap); padding: 24px var(--ui-pad); text-align: center;
      border: var(--border) dashed var(--line); border-radius: var(--radius-lg); color: var(--dim);
    }
    .ui-empty b { font: 700 var(--ui-subtitle-size) var(--display); color: var(--ink); }
    .ui-empty p { margin: 0; max-width: 34ch; }
    .ui-empty[data-variant="line"] { display: block; padding: 0; border: 0; border-radius: 0; text-align: start; font-size: var(--ui-note-size); line-height: 1.35; }
  `, { lowSpecificity: true });

  Object.assign(Kit.ui, { Stack, Cluster, Empty, ROW_BREAKPOINTS });
})();
