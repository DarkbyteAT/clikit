/**
 * Heartwood theme: each player's end of the screen is a flat field of their beetles' colour, cream lettering on it, and
 * the wood between them left bare.
 *
 * Owns:  `HEARTWOOD.LOOK` (colours the scene and the interface share) and `HEARTWOOD.theme` (fonts, tokens and the
 *        scoped stylesheet; class names starting `hw-` are built in heartwood-hud.js).
 * Does not own: markup (heartwood-hud.js) or anything drawn in the scene (heartwood-view.js).
 */
(() => {
  /** The two teams. `shape` picks the horns, so they differ without colour too. */
  const TEAMS = [
    { name: 'Stags', shape: 'stag', shell: 0xc4175c, dark: 0x650a35, field: '#a3124c', deep: '#5d0a2d' },
    { name: 'Rhinos', shape: 'rhino', shell: 0x12a8a0, dark: 0x07514f, field: '#0b7d79', deep: '#064644' },
  ];
  const CREAM = '#fff3dc';
  const SAP = '#ffb52e';

  const CSS = `
    ${TEAMS.map(({ shape, field, deep }) => `& .hw-${shape} { --field: ${field}; --deep: ${deep}; }`).join('\n    ')}
    & .hw-end { container-type: size; background: var(--field); transition: background .25s; padding: 0; }
    & .hw-end.hw-waiting { background: var(--deep); }
    & .hw-inner { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 6px; padding: 8px 12px 10px; }
    & .hw-line { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 30px; }
    & .hw-say { margin: 0; font: 400 18px/1.1 var(--display); text-align: right; text-wrap: balance; }
    & .hw-end.hw-waiting .hw-say { font: 500 14px/1.2 var(--body); opacity: .85; }
    & .hw-drops { display: flex; gap: 3px; flex: none; }
    & .hw-drops svg { width: 17px; height: 23px; }
    & .hw-drops path { fill: none; stroke: ${CREAM}; stroke-width: 1.6; opacity: .55; }
    & .hw-drops [data-on] path { fill: ${SAP}; stroke: ${SAP}; opacity: 1; }
    & .hw-drops [data-fresh] { animation: hw-drop .5s cubic-bezier(.2, 1.8, .4, 1); }
    @keyframes hw-drop { from { transform: translateY(-16px) scale(1.7); opacity: 0; } }
    & .hw-team { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    & .hw-beetle { pointer-events: auto; min-height: 44px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; padding: 3px 2px; border-radius: 12px; border: 2px solid transparent; background: rgba(0, 0, 0, .16); color: ${CREAM}; font: 600 13px/1.15 var(--body); }
    & .hw-beetle svg { flex: 1 1 0; min-height: 0; max-height: 64px; width: 100%; }
    & .hw-beetle span { display: block; max-width: 100%; white-space: nowrap; }
    & .hw-beetle[aria-pressed="true"] { background: ${CREAM}; color: #3a1320; }
    & .hw-beetle[data-state="spent"] { opacity: .32; background: none; }
    & .hw-beetle[data-state="grow"] { border-color: ${SAP}; }
    & .hw-beetle:disabled { cursor: default; }
    & .hw-run { height: 8px; border-radius: 4px; background: rgba(0, 0, 0, .3); overflow: hidden; width: 96px; flex: none; }
    & .hw-run i { display: block; height: 100%; background: ${SAP}; transform-origin: left; }
    /* A tablet on a table is read from farther off than a phone. */
    @container (min-height: 180px) and (min-width: 301px) {
      & .hw-inner { padding: 12px 20px 16px; gap: 10px; }
      & .hw-say { font-size: 26px; }
      & .hw-end.hw-waiting .hw-say { font-size: 19px; }
      & .hw-drops svg { width: 24px; height: 32px; }
      & .hw-team { gap: 12px; }
      & .hw-beetle { font-size: 16px; }
      & .hw-beetle svg { max-height: 88px; }
      & .hw-run { width: 180px; height: 12px; }
    }
    /* A tall, narrow end (side by side at a monitor): the four beetles stand two by two. */
    @container (max-width: 300px) {
      & .hw-inner { justify-content: center; gap: 16px; }
      & .hw-line { flex-direction: column; align-items: flex-start; min-height: 96px; }
      & .hw-say { text-align: left; font-size: 24px; }
      & .hw-end.hw-waiting .hw-say { font-size: 16px; }
      & .hw-team { flex: 0 1 260px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    & .hw-middle { align-items: center; justify-content: center; }
    & .hw-title { margin: 0; font: 400 clamp(40px, 12vw, 64px)/1 var(--display); color: ${CREAM}; text-shadow: 0 2px 0 #5a2712, 0 0 26px #5a2712; }
    & .hw-offer { width: min(330px, calc(100% - 32px)); display: flex; flex-direction: column; gap: 8px; pointer-events: auto; }
    & .hw-offer h2, & .hw-over h2 { margin: 0; font: 400 24px/1.05 var(--display); text-align: center; color: ${CREAM}; text-shadow: 0 2px 0 #4a200f, 0 0 16px #4a200f; }
    & .hw-card { display: grid; grid-template-columns: 34px minmax(0, 1fr); column-gap: 12px; align-items: center; text-align: left; padding: 9px 14px; border-radius: 14px; background: ${CREAM}; color: #3a2015; box-shadow: 0 3px 0 rgba(58, 24, 10, .55); min-height: 58px; }
    & .hw-card i { grid-row: 1 / 3; width: 34px; height: 34px; border-radius: 50%; background: var(--mark); box-shadow: inset 0 0 0 3px rgba(58, 32, 21, .28); }
    & .hw-card b { font: 400 18px/1.1 var(--display); }
    & .hw-card span { font: 500 14px/1.25 var(--body); }
    & .hw-card[aria-pressed="true"] { background: ${SAP}; transform: translateY(2px); box-shadow: 0 1px 0 rgba(58, 24, 10, .55); }
    & .hw-over { width: min(330px, calc(100% - 32px)); display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 20px 18px; border-radius: 22px; background: var(--deep); text-align: center; pointer-events: auto; }
    & .hw-over h2 { font-size: 34px; text-shadow: none; }
    & .hw-over p { margin: 0; font: 500 15px/1.35 var(--body); }
    & .hw-over .hw-opens { padding: 8px 14px; border-radius: 12px; background: rgba(0, 0, 0, .25); }
    & .hw-over .hw-opens b { color: ${SAP}; font-weight: 700; }
    & .hw-menu { position: fixed; pointer-events: auto; }
    & .hw-menu .ui-button { font: 600 14px var(--body); background: rgba(20, 28, 20, .78); border: 0; min-width: 60px; }
    & .ui-dialog-body p { margin: 0; line-height: 1.45; color: ${CREAM}; font-size: 16px; }
    @media (prefers-reduced-motion: reduce) { & .hw-drops [data-fresh] { animation: none; } }
  `;

  const theme = {
    skin: 'glass',
    fonts: ['Caprasimo', 'Figtree:wght@500;600;700'],
    tokens: {
      '--display': '"Caprasimo", "Cooper Black", Georgia, serif',
      '--body': '"Figtree", system-ui, -apple-system, "Segoe UI", sans-serif',
      '--ink': CREAM,
      '--dim': '#e2cfae',
      '--panel': '#3a2417',
      '--line': 'rgba(255, 243, 220, .22)',
      '--accent': SAP,
      '--accent-ink': '#3a2015',
      '--accent-edge': '#b87410',
      '--scrim': 'rgba(18, 12, 8, .6)',
      '--radius': '12px',
      '--radius-lg': '16px',
      '--blur': '0px',
      '--label-case': 'none',
      '--label-spacing': '0',
    },
    css: CSS,
  };

  Object.assign(window.HEARTWOOD, { LOOK: { TEAMS, CREAM, SAP }, theme });
})();
