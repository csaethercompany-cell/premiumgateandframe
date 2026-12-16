/* Liquid 0.31: the two signature ways to finish a sale (Design Law, the seven looks).
 *
 *   Liquid:    slide to pay. The knob is dragged along the glass pill; past 60 percent of the way the sale is
 *              completed. A plain tap still completes it too, so no cashier is ever stuck.
 *   Executive: touch and hold to charge. A line fills across the button in 0.9 s, then the sale is completed.
 *              Letting go early cancels it. A short tap only says "Touch and hold to charge".
 *
 * Both only decide WHEN the existing Complete button is pressed: they call its own click once, so the sale
 * goes through exactly the same code as everywhere else, and one gesture can only ever make one sale.
 * The Enter key (a click with no pointer) is never held back. */
(function () {
  const A = window.A;
  const mode = () => A.lookState && A.lookState.mode;
  let allow = false;      // the next click on #complete was produced by a finished gesture
  let drag = null;        // slide state
  let hold = null;        // hold state
  let heldAt = 0;         // when a hold last charged: the click the finger makes on letting go is swallowed quietly

  const target = e => e.target && e.target.closest && e.target.closest('#complete');

  document.addEventListener('click', e => {
    const b = target(e); if (!b) return;
    if (allow) { allow = false; return; }
    const m = mode();
    if (e.detail === 0) return;                         // keyboard: Enter or Space
    if (m === 'flow' && drag && drag.moved) { e.preventDefault(); e.stopImmediatePropagation(); drag = null; return; }
    if (m === 'executive') { e.preventDefault(); e.stopImmediatePropagation(); if (!b.disabled && Date.now() - heldAt > 1500) A.toast('Touch and hold to charge.'); }
  }, true);

  function fire(b) { if (b.disabled || !b.isConnected) return; allow = true; b.click(); allow = false; }

  document.addEventListener('pointerdown', e => {
    const b = target(e); if (!b || b.disabled || e.button > 0) return;
    const m = mode();
    if (m === 'flow') {
      const r = b.getBoundingClientRect();
      drag = { b, x0: e.clientX, room: Math.max(40, r.width - r.height), moved: false, id: e.pointerId };
      try { b.setPointerCapture(e.pointerId); } catch (x) { /* not supported */ }
    } else if (m === 'executive') {
      b.classList.remove('held'); void b.offsetWidth; b.classList.add('holding');
      hold = { b, t: setTimeout(() => { if (!hold) return; b.classList.remove('holding'); b.classList.add('held'); hold = null; heldAt = Date.now(); fire(b); }, 900) };
    }
  }, true);
  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = Math.max(0, Math.min(drag.room, e.clientX - drag.x0));
    if (dx > 6) drag.moved = true;
    drag.b.style.setProperty('--slide', dx + 'px');
  }, { passive: true });
  const endSlide = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const d = drag, dx = Math.max(0, Math.min(d.room, (e ? e.clientX : d.x0) - d.x0));
    d.b.style.removeProperty('--slide');
    if (d.moved && dx >= d.room * 0.6) { drag = null; fire(d.b); }
    else if (!d.moved) drag = null;                     // a tap: its click goes through as usual
    // a short drag leaves drag.moved set, so the click that follows is swallowed once; if no click follows
    // (the finger was let go off the button), it is cleared so the next real tap is never lost
    else setTimeout(() => { if (drag === d) drag = null; }, 400);
  };
  const endHold = () => { if (!hold) return; clearTimeout(hold.t); hold.b.classList.remove('holding'); hold = null; };
  document.addEventListener('pointerup', e => { endSlide(e); endHold(); }, true);
  document.addEventListener('pointercancel', e => { endSlide(e); endHold(); }, true);
  // A long press on a phone opens the browser's own menu, which would cut the hold short.
  document.addEventListener('contextmenu', e => { if (target(e) && mode() === 'executive') e.preventDefault(); }, true);
  document.addEventListener('pointerleave', e => { if (hold && e.target === hold.b) endHold(); }, true);
})();
