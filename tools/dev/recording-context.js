/**
 * Dev tools recording canvas contexts: 2D contexts that draw nothing and write down what they are asked, so a node process can
 * run a board painter and count or inspect what it does.
 *
 * Owns:  `recordingContext` (every call in order, with the state it was made in), `countingContext` (how many calls of each
 *        kind, cheap enough to time a painter with) and `stubGlobals` (the `document` and `DOMMatrix` a painter reaches for).
 * Does not own: what a painter should ask for (tools/test-board-tiling.js and tools/bench.js hold that), or pixels: nothing here
 *        rasterises, so a time taken against these is the painter's own and leaves out the browser's drawing.
 */
'use strict';

/** The size of the canvas a context reports, CSS pixels, when the caller gives none. */
const DEFAULT_SIZE = { width: 600, height: 480 };
/** Context properties a painter sets and later reads back: a recording context keeps them as a real one does. */
const FIRST_STATE = { lineWidth: 1, globalAlpha: 1, lineDash: [], fillStyle: '', strokeStyle: '', lineJoin: 'miter', lineCap: 'butt' };
const BYTES_A_PIXEL = 4;

/**
 * What the methods that answer with an object return, so a painter that asks for one can go on.
 * @param {string} name  the method called
 * @returns {function(...*): *|undefined}  a replacement for the method, or undefined when the method returns nothing
 */
const answerOf = (name) => {
  if (name === 'measureText') return (text) => ({ width: String(text).length * 7 });
  if (name === 'createRadialGradient' || name === 'createLinearGradient') return () => ({ addColorStop: () => {} });
  if (name === 'createPattern') return () => ({ setTransform: () => {} });
  if (name === 'createImageData') return (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * BYTES_A_PIXEL) });
  if (name === 'getImageData') return () => ({ width: 1, height: 1, data: new Uint8ClampedArray(BYTES_A_PIXEL) });
  return undefined;
};

/**
 * A 2D context that writes down what it is asked and the state it is asked in: the calls in order, each with the line width,
 * opacity and dash that were set when it was made. It draws nothing.
 * @param {{width?: number, height?: number}} [size]  what `context.canvas` reports
 * @returns {{context: Object, calls: Array<Object>}}
 * @complexity O(1) a call, O(calls) space
 */
const recordingContext = (size = DEFAULT_SIZE) => {
  const calls = [];
  const state = { ...FIRST_STATE };
  const saved = [];
  const canvas = { width: size.width || DEFAULT_SIZE.width, height: size.height || DEFAULT_SIZE.height };
  const context = new Proxy({}, {
    get: (_target, name) => {
      if (name in state) return state[name];
      if (name === 'canvas') return canvas;
      if (answerOf(name)) return answerOf(name);
      return (...args) => {
        if (name === 'save') saved.push({ ...state });
        if (name === 'restore') Object.assign(state, saved.pop());
        if (name === 'setLineDash') state.lineDash = args[0];
        calls.push({ op: name, args, lineWidth: state.lineWidth, globalAlpha: state.globalAlpha, dash: state.lineDash.slice(), fillStyle: state.fillStyle, strokeStyle: state.strokeStyle, lineJoin: state.lineJoin, lineCap: state.lineCap });
      };
    },
    set: (_target, name, value) => {
      state[name] = value;
      return true;
    },
  });
  return { context, calls };
};

/**
 * A 2D context that counts what it is asked, by kind of call, and keeps nothing else: the cheapest stand-in that lets a painter run.
 * @param {{width?: number, height?: number}} [size]  what `context.canvas` reports, in the context's own pixels
 * @returns {{context: Object, counts: Object<string, number>}}  `counts` is by method name; assigning a property counts nothing
 * @complexity O(1) a call, O(kinds of call) space
 */
const countingContext = (size = DEFAULT_SIZE) => {
  const counts = {};
  const state = {};
  const canvas = { width: size.width || DEFAULT_SIZE.width, height: size.height || DEFAULT_SIZE.height };
  const methods = {};
  const context = new Proxy({}, {
    get: (_target, name) => {
      if (name in state) return state[name];
      if (name === 'canvas') return canvas;
      if (!methods[name]) {
        const answer = answerOf(name);
        methods[name] = (...args) => {
          counts[name] = (counts[name] || 0) + 1;
          return answer ? answer(...args) : undefined;
        };
      }
      return methods[name];
    },
    set: (_target, name, value) => {
      state[name] = value;
      return true;
    },
  });
  return { context, counts };
};

/**
 * The browser globals a board painter reaches for beyond the context it is given: a `document` that has canvases and nothing else
 * (each canvas is a counting context's, so a painter that makes a scratch canvas, a texture tile or the fog's small image, runs), and a
 * `DOMMatrix` that holds a scale (a texture pattern is laid at its own scale). Put them on a sandbox's global.
 * @returns {{document: {createElement: function(string): Object}, DOMMatrix: function(): void}}
 */
const stubGlobals = () => ({
  document: {
    createElement: () => {
      const { context } = countingContext({ width: 1, height: 1 });
      return { width: 1, height: 1, getContext: () => context };
    },
  },
  DOMMatrix: class {
    scale() {
      return this;
    }
  },
});

module.exports = { recordingContext, countingContext, stubGlobals };
