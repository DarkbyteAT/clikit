/**
 * Kit ui measure: the hook that reports a box's size as it changes.
 *
 * Owns:  `Kit.ui.useMeasured`: a ref to a box in, a signal of its inner size in CSS pixels out, kept current by a
 *        ResizeObserver (or a window resize listener where the browser has none).
 * Does not own: what the box draws, or any layout rule (the caller sizes the box). The pure size reading is
 *        `Kit.uiLogic.boxSizeOf` in ui/logic.js.
 *
 * @layer presentation
 * @needs core ui ui/logic ui/core
 */
(() => {
  if (!Kit.ui.html) return;
  const { useSignal, useEffect } = Kit.ui;
  const { boxSizeOf } = Kit.uiLogic;

  /**
   * The inner size of a box (its `clientWidth` and `clientHeight`, CSS pixels) as a signal that follows the box.
   * Put the ref on the element to measure; the hook starts observing when the component mounts and stops when it
   * unmounts. A new size is written only when the width or height changed, so a matching resize draws nothing.
   * @param {{current: ?Element}} holder a ref whose `current` is the box, such as Kit.ui.useRef(null)
   * @param {readonly unknown[]} [dependencies=[]] re-observe when one of these changes (for a box that is replaced)
   * @returns {Object} a Signal of `{width, height}`, 0 by 0 until the box is in the page
   * @complexity O(1) per resize callback; one observer per mounted component
   * @example
   * const box = Kit.ui.useRef(null);
   * const size = Kit.ui.useMeasured(box);
   * return html`<div ref=${box}>${size.value.width} by ${size.value.height}</div>`;
   */
  const useMeasured = (holder, dependencies = []) => {
    const size = useSignal(boxSizeOf(null));
    useEffect(() => {
      const element = holder && holder.current ? holder.current : null;
      if (!element) return undefined;
      const update = () => {
        const now = boxSizeOf(element);
        if (now.width !== size.value.width || now.height !== size.value.height) size.value = now;
      };
      update();
      if (typeof ResizeObserver === 'undefined') {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
      }
      const watcher = new ResizeObserver(update);
      watcher.observe(element);
      return () => watcher.disconnect();
    }, dependencies);
    return size;
  };

  // Written as an object literal so a bundle's type declarations follow it to useMeasured's docstring.
  Object.assign(Kit.ui, { useMeasured });
})();
