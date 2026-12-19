/**
 * Kit ui step rail: the steps of a job done in a fixed order, each with what was chosen at it, and the one open now.
 *
 * Owns:  `Kit.ui.StepRail`: a named navigation list of steps. Standing (the default), it is a column: each step a
 *        finger-high button with its number or a done mark, its name, and one quiet line of its answer (or why it
 *        cannot be opened yet), the open step marked `aria-current="step"`. Lying, it is one line ("3 of 7: Seeds")
 *        that opens the whole list under it, for the top of a phone screen. A screen reader hears each step's name,
 *        then whether it is done and its answer, or why it is unavailable; the list says how many steps there are.
 * Does not own: what a step holds or the order of steps (the page's), Back and Next (Buttons the page lays out,
 *        with Kit.uiLogic.stepRailNeighbours), or the checks and words (kit/ui/pick-logic.js).
 *
 * The conventions are D&D Beyond's character builder (numbered steps in a fixed order, the choice made shown at each
 * step), Baldur's Gate 3's and Solasta's character creation (the steps as a column beside the work, the current one
 * lit, any step reachable once open), and on a phone the one-line "step 3 of 7" of a mobile checkout.
 *
 * @layer presentation
 * @needs core sfx ui ui/pick-logic ui/core ui/icon ui/scroll
 */
(() => {
  if (!Kit.ui.html) return;
  const { html, read, classes, css, uid, useSignal, useRef, Icon, ScrollPane } = Kit.ui;
  const { stepRailChecked, stepRailPlace, stepRailSaid } = Kit.uiLogic;

  /** The done mark, on the 24-unit square Kit.ui.Icon draws. */
  const DONE_PATH = 'M5 12l5 5L20 7';
  /** The mark of the lying rail's line, pointing down while shut and up while open. */
  const OPENS_PATH = 'M6 9l6 6l6-6';

  /**
   * A step's state as the rail's `data-state` names it, for its look.
   * @param {Object} step a checked step
   * @param {string} current the open step's id
   * @returns {'current'|'done'|'unavailable'|'todo'}
   */
  const stateOf = (step, current) => {
    if (step.id === current) return 'current';
    if (step.disabled === true) return 'unavailable';
    return step.done === true ? 'done' : 'todo';
  };

  /**
   * The rail. Any prop may be a plain value or a signal.
   * @param {Object} props
   * @param {string|Object} props.label the rail's name, said by a screen reader ("Steps of the garden")
   * @param {Array<{id: string, label: string, answer?: string, done?: boolean, disabled?: boolean, why?: string}>|Object} props.steps
   *   the steps in order; a disabled step must say why (Kit.uiLogic.stepRailChecked refuses one that does not)
   * @param {string|Object} props.current the open step's id
   * @param {function(string): void} [props.onChoose] called with the id of a step a person opens
   * @param {boolean|Object} [props.lying=false] draw it as one line that opens the list, for the top of a phone screen
   * @param {Record<string, string>} [props.words] laid over Kit.uiLogic.STEP_RAIL_WORDS
   * @param {?string} [props.sound='click'] Kit.sfx name played when a step is opened; null for silence
   * @param {string} [props.id]
   * @param {string} [props.class] extra CSS classes
   * @complexity O(steps) elements and time a drawing
   * @example
   * html`<${StepRail} label="Steps" steps=${steps} current=${open} onChoose=${(id) => (open.value = id)} />`
   */
  const StepRail = ({ label, steps, current, onChoose, lying = false, words, sound = 'click', id, class: className }) => {
    const checked = stepRailChecked({ label: read(label), steps: read(steps), current: read(current) });
    const isLying = Boolean(read(lying));
    const isOpen = useSignal(false);
    const ids = useRef(null);
    if (!ids.current) ids.current = { list: uid('steps'), step: uid('step') };
    const place = stepRailPlace(checked.steps, checked.current, words);
    const open = (step) => {
      if (step.disabled === true) return;
      if (sound) Kit.sfx.play(sound);
      isOpen.value = false;
      if (onChoose && step.id !== checked.current) onChoose(step.id);
    };
    const stepView = (step, index) => {
      const state = stateOf(step, checked.current);
      const nameId = ids.current.step + '-' + index + '-name';
      const saidId = ids.current.step + '-' + index + '-said';
      const shownLine = step.disabled === true ? step.why : step.answer;
      return html`<li key=${step.id} class="ui-step-rail-step" data-state=${state}>
        <button
          type="button"
          class="ui-step-rail-button"
          aria-current=${state === 'current' ? 'step' : undefined}
          aria-disabled=${step.disabled === true ? 'true' : undefined}
          aria-labelledby=${nameId}
          aria-describedby=${saidId}
          onClick=${(event) => {
            event.stopPropagation();
            open(step);
          }}
        >
          <span class="ui-step-rail-mark" aria-hidden="true">${step.done === true && state !== 'current' ? html`<${Icon} path=${DONE_PATH} />` : index + 1}</span>
          <span class="ui-step-rail-text">
            <span class="ui-step-rail-name" id=${nameId}>${step.label}</span>
            ${shownLine ? html`<span class="ui-step-rail-answer ui-lines-cut" aria-hidden="true">${shownLine}</span>` : null}
          </span>
          <span class="ui-visually-hidden" id=${saidId}>${stepRailSaid(step, words)}</span>
        </button>
      </li>`;
    };
    const list = html`<ol class="ui-step-rail-list" id=${ids.current.list}>${checked.steps.map(stepView)}</ol>`;
    return html`<nav id=${id} class=${classes('ui-step-rail', className)} aria-label=${checked.label} data-lying=${isLying ? '' : undefined} data-open=${isLying && isOpen.value ? '' : undefined}>
      ${isLying
        ? html`<button
            type="button"
            class="ui-step-rail-place"
            aria-expanded=${String(isOpen.value)}
            aria-controls=${ids.current.list}
            onClick=${(event) => {
              event.stopPropagation();
              isOpen.value = !isOpen.value;
            }}
          ><span class="ui-step-rail-place-text">${place.line}</span><${Icon} class="ui-step-rail-opens" path=${OPENS_PATH} /></button>
          ${isOpen.value ? list : null}`
        : html`<${ScrollPane} fill label=${checked.label} class="ui-step-rail-pane">${list}<//>`}
    </nav>`;
  };

  css(`
    .ui-step-rail { display: flex; flex-direction: column; gap: 4px; min-width: 0; min-height: 0; pointer-events: auto; color: var(--ink); font-family: var(--body); }
    .ui-step-rail-pane { flex: 1 1 auto; }
    .ui-step-rail-list { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
    .ui-step-rail-button, .ui-step-rail-place {
      width: 100%; min-height: var(--ui-hit); display: flex; align-items: center; gap: 10px; padding: 6px 10px; text-align: start;
      color: inherit; background: transparent; border: 0; border-radius: var(--radius); font: inherit; cursor: pointer;
      transition: background var(--ui-speed), color var(--ui-speed);
    }
    .ui-step-rail-button:hover:not([aria-disabled="true"]), .ui-step-rail-place:hover { background: color-mix(in srgb, var(--ink) 7%, transparent); }
    .ui-step-rail-button:focus-visible, .ui-step-rail-place:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .ui-step-rail-mark {
      flex: none; width: 26px; height: 26px; display: grid; place-items: center; border-radius: 50%;
      background: color-mix(in srgb, var(--ink) 10%, transparent); color: var(--dim); font: 700 13px var(--display); font-variant-numeric: tabular-nums;
    }
    .ui-step-rail-mark .ui-icon { width: 16px; height: 16px; }
    .ui-step-rail-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .ui-step-rail-name { font: 700 var(--ui-button-size) var(--display); line-height: 1.2; }
    /* An answer wraps to a second line before it is cut, so a narrow rail shows "Pea, Runner bean, Carrot" whole rather
       than "Pea, Runner be..."; past two lines the cut ends in an ellipsis. The whole answer is in the step's description. */
    .ui-step-rail-answer { --ui-most-lines: 2; color: var(--dim); font-size: var(--ui-note-size); line-height: 1.3; overflow-wrap: anywhere; }
    .ui-step-rail-step[data-state="current"] .ui-step-rail-button { background: var(--accent-soft); color: var(--accent); }
    .ui-step-rail-step[data-state="current"] .ui-step-rail-mark { background: var(--accent); color: var(--accent-ink); }
    .ui-step-rail-step[data-state="done"] .ui-step-rail-mark { background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--accent); }
    .ui-step-rail-step[data-state="unavailable"] .ui-step-rail-button { cursor: not-allowed; }
    .ui-step-rail-step[data-state="unavailable"] .ui-step-rail-name { color: var(--dim); }
    .ui-step-rail-place { justify-content: space-between; background: color-mix(in srgb, var(--ink) 6%, transparent); font: 700 var(--ui-button-size) var(--display); }
    .ui-step-rail-place-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ui-step-rail-opens { flex: none; transition: transform var(--ui-speed); }
    .ui-step-rail[data-open] .ui-step-rail-opens { transform: rotate(180deg); }
  `, { lowSpecificity: true });

  // Written as an object literal so a bundle's type declarations follow it to StepRail's docstring.
  Object.assign(Kit.ui, { StepRail });
})();
