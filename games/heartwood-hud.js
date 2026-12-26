/**
 * Heartwood interface: the two ends of the screen and what appears between them, as components.
 *
 * Owns:  the markup of a player's end (score, one line of words, four beetles), the shared offer that turns to whoever is
 *        choosing, the end of the match, the title and the menu.
 * Does not own: the match (it is handed a picture of it and calls back), the words' look (heartwood-theme.js), where
 *        the ends are (`Kit.facing`) or the scene.
 */
(() => {
  const { html, computed, Button, Seat, Toggle } = Kit.ui;
  const { TUNING, TRAITS, LOOK } = window.HEARTWOOD;
  const { TEAMS } = LOOK;
  const cssColor = (hex) => '#' + hex.toString(16).padStart(6, '0');
  const isPointingFinely = () => !window.matchMedia('(pointer: coarse)').matches;

  /** Horns by team shape, drawn above a body whose head is at y = 14. */
  const HORNS = {
    stag: 'M13 11 C6 8 7 2 12 1 M21 11 C28 8 27 2 22 1 M8.5 5 L11 6.5 M25.5 5 L23 6.5',
    rhino: 'M17 12 C16 6 17 3 19 0.5',
  };

  /** A beetle from above, as the scene draws it: horns, head, shell, and a pair of spots for each trait. */
  const BeetleIcon = ({ team, traits }) => html`<svg viewBox="0 0 34 40" aria-hidden="true">
    <path d=${HORNS[team.shape]} fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
    <path d="M7 19 L2 15 M6 26 L1 27 M8 32 L4 37 M27 19 L32 15 M28 26 L33 27 M26 32 L30 37" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    <ellipse cx="17" cy="14" rx="8" ry="5" fill="currentColor" />
    <ellipse cx="17" cy="26" rx="11" ry="12" fill=${cssColor(team.shell)} stroke="#fff3dc" stroke-width="1.2" />
    <path d="M17 15 V38" stroke=${cssColor(team.dark)} stroke-width="1.2" />
    ${traits.map((id, index) => html`<g fill=${cssColor(TRAITS.byId(id).color)}><circle cx="11.5" cy=${22 + index * 8} r="3" /><circle cx="22.5" cy=${22 + index * 8} r="3" /></g>`)}
  </svg>`;

  /** The score as drops of sap: one outline per drop needed, filled as they are won. */
  const Drops = ({ score, fresh }) => html`<div class="hw-drops" role="img" aria-label=${`${score} of ${TUNING.targetScore} drops`}>
    ${Array.from({ length: Math.max(TUNING.targetScore, score) }, (_unused, index) => html`<svg key=${`${index}-${index < score}`} viewBox="0 0 17 23" data-on=${index < score ? '' : undefined} data-fresh=${index < score && index >= score - fresh ? '' : undefined}><path d="M8.5 1.5 C11 7 15.5 10 15.5 14.8 A7 7 0 0 1 1.5 14.8 C1.5 10 6 7 8.5 1.500Z" /></svg>`)}
  </div>`;

  /**
   * One player's end of the screen.
   * @param {{seat: Object, index: number, picture: Object, stamina: Object, actions: Object}} props `picture` is a signal
   *   of what heartwood.js `pictureOf` returns
   */
  const End = ({ seat, index, picture, stamina, actions }) => {
    const { phase, teams, left, scores, liveSeat, selected, chosenTrait, words, fresh, isScurryShown } = picture.value;
    const team = TEAMS[index];
    const isLive = liveSeat === index;
    const isGrowing = isLive && phase === 'draft';
    const stateOf = (beetle) => {
      if (isGrowing) return chosenTrait && actions.canGrow(index, beetle, chosenTrait) ? 'grow' : 'idle';
      return phase === 'draft' || phase === 'over' || left[index].includes(beetle) ? 'ready' : 'spent';
    };
    const press = (beetle) => (isGrowing ? actions.grow(beetle) : actions.select(beetle));
    const canPress = (beetle) => isLive && (isGrowing ? stateOf(beetle) === 'grow' : phase === 'throw' && stateOf(beetle) === 'ready');
    return html`<${Seat} seat=${seat} class=${`hw-end hw-${team.shape} ${isLive ? 'hw-live' : 'hw-waiting'}`} label=${team.name}>
      <div class="hw-inner">
        <div class="hw-line">
          <${Drops} score=${scores[index]} fresh=${fresh[index]} />
          ${isScurryShown && isLive ? html`<div class="hw-run" role="meter" aria-label="Scurry left" aria-valuemin="0" aria-valuemax="1"><i style=${computed(() => `transform: scaleX(${stamina.value})`)}></i></div>` : null}
          <p class="hw-say" aria-live="polite">${words[index]}</p>
        </div>
        <div class="hw-team">
          ${teams[index].map(
            ({ traits }, beetle) => html`<button type="button" class="hw-beetle" key=${beetle} data-state=${stateOf(beetle)} disabled=${!canPress(beetle)}
            aria-pressed=${String(isLive && phase === 'throw' && selected === beetle)} aria-label=${`Beetle ${beetle + 1}${traits.length ? `, ${traits.map((id) => TRAITS.byId(id).name).join(', ')}` : ', plain'}`} onClick=${() => press(beetle)}>
            <${BeetleIcon} team=${team} traits=${traits} />
            ${traits.map((id) => html`<span key=${id}>${TRAITS.byId(id).name}</span>`)}
          </button>`
          )}
        </div>
      </div>
    <//>`;
  };

  /** The offer between rounds: it lies on the stump and turns round to whoever is choosing. */
  const Offer = ({ picture, choose }) => {
    const { offer, liveSeat, chosenTrait } = picture.value;
    return html`<div class="hw-offer">
      <h2>${TEAMS[liveSeat].name}, grow a trait</h2>
      ${offer.map((id) => {
        const row = TRAITS.byId(id);
        return html`<button type="button" class="hw-card" key=${id} aria-pressed=${String(chosenTrait === id)} style=${`--mark: ${cssColor(row.color)}`} onClick=${() => choose(id)}><i></i><b>${row.name}</b><span>${row.text}</span></button>`;
      })}
    </div>`;
  };

  /** The end of a match: who won, the pair's record, and what finishing it opened. */
  const Over = ({ picture, onAgain }) => {
    const { winner, scores, record, opened } = picture.value;
    const team = TEAMS[winner];
    return html`<div class="hw-over" style=${`--deep: ${team.deep}`}>
      <h2>${team.name} win</h2>
      <p>${scores[winner]} drops to ${scores[1 - winner]}. Between you: ${TEAMS[0].name} ${record.wins[0]}, ${TEAMS[1].name} ${record.wins[1]}.</p>
      ${opened.map((row) => html`<p class="hw-opens" key=${row.id}><b>${row.name}</b> ${row.wood ? 'stump found' : 'trait found'}. ${row.text}</p>`)}
      <${Button} variant="primary" onClick=${onAgain}>Play again<//>
    </div>`;
  };

  /** What lies between the two ends: the title before the first throw, the offer, or the result. */
  const Middle = ({ layout, picture, actions }) => {
    const { phase, liveSeat, winner, isFresh } = picture.value;
    const { seats, stage } = layout.value;
    const facing = phase === 'over' ? winner : phase === 'draft' ? liveSeat : 0;
    const content =
      phase === 'draft'
        ? html`<${Offer} picture=${picture} choose=${actions.choose} />`
        : phase === 'over'
          ? html`<${Over} picture=${picture} onAgain=${actions.again} />`
          : isFresh
            ? html`<h1 class="hw-title">Heartwood</h1>`
            : null;
    return content && html`<${Seat} seat=${seats[facing]} rect=${stage} class="hw-middle">${content}<//>`;
  };

  const HOW_TO = [
    'Take turns. Pull back anywhere on the wood and let go: your beetle slides the other way.',
    `Tap your end of the rim to start from there. While your beetle runs, hold a finger down to make it scurry farther.`,
    'When all eight are thrown, only the side nearest the heart scores: one drop for each beetle nearer than the other side’s best. It must touch the dark wood.',
    `First to ${TUNING.targetScore} drops wins. Between rounds you each grow a trait on a beetle, and whoever is behind picks first.`,
  ];
  const KEYS = 'Keyboard: left and right walk the rim, up pulls back, then left and right aim. Space lets go. Hold an arrow to scurry.';

  /** The body of the menu dialog. */
  const Menu = ({ played, sound, onRestart }) => html`
    ${HOW_TO.map((line) => html`<p key=${line}>${line}</p>`)}
    ${isPointingFinely() ? html`<p>${KEYS}</p>` : null}
    <p>${played} ${played === 1 ? 'match' : 'matches'} finished together. Each one opens a new trait or stump, up to nine.</p>
    <${Toggle} label="Sound" checked=${sound} onChange=${(isOn) => Kit.sfx.setMuted(!isOn)} />
    <${Button} onClick=${onRestart}>Start this match over<//>`;

  /**
   * Puts the interface on the page.
   * @param {Object} ui `ctx.ui`
   * @param {{layout: Object, picture: Object, stamina: Object, actions: Object}} parts signals of the screen's layout,
   *   the picture and the scurry meter (0..1), and what presses do
   */
  const mount = (ui, { layout, picture, stamina, actions }) => {
    const seatOf = (index) => computed(() => layout.value.seats[index]);
    const openMenu = () =>
      ui
        .dialog({ title: 'Heartwood', body: (close) => html`<${Menu} played=${picture.peek().record.played} sound=${!Kit.sfx.muted} onRestart=${() => close('restart')} />` })
        .then((answer) => answer === 'restart' && actions.again());
    const corner = computed(() => `left: ${layout.value.stage.x + layout.value.stage.w - 72}px; top: ${layout.value.stage.y + layout.value.stage.h - 52}px;`);
    ui.mount(html`
      <${End} index=${0} seat=${seatOf(0)} picture=${picture} stamina=${stamina} actions=${actions} />
      <${End} index=${1} seat=${seatOf(1)} picture=${picture} stamina=${stamina} actions=${actions} />
      <${Middle} layout=${layout} picture=${picture} actions=${actions} />
      <div class="hw-menu" style=${corner}><${Button} onClick=${openMenu}>Menu<//></div>`);
  };

  window.HEARTWOOD.hud = { mount };
})();
