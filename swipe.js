// Deslizar una fila hacia la izquierda para borrarla. Uso:
//   Swipe.attach(contenedor, '.fila', id => borrar(id))   // cada fila lleva data-id
// La fila se desplaza y deja ver un botón "Borrar"; al tocarlo (o al deslizar hasta el final) se borra.
(function (root) {
  const W = 88;   // ancho del botón de borrar
  function attach(container, selector, cb) {
    if (!container) return;
    container._swipeCb = cb;                 // se puede volver a llamar tras repintar: solo se engancha una vez
    if (container._swipeOn) return;
    container._swipeOn = true;
    const onDelete = (id, r) => container._swipeCb(id, r);
    let row = null, startX = 0, startY = 0, dx = 0, mode = '', opened = null;

    const body = r => r.querySelector('.sw-body');
    const set = (r, x, anim) => { const b = body(r); if (!b) return; r.classList.toggle('sw-on', x < 0); b.style.transition = anim ? 'transform .22s cubic-bezier(.2,.8,.2,1)' : 'none'; b.style.transform = x ? `translateX(${x}px)` : ''; };
    const close = r => { if (r) { set(r, 0, true); if (opened === r) opened = null; } };

    container.addEventListener('pointerdown', e => {
      const r = e.target.closest(selector);
      if (!r || !container.contains(r) || e.target.closest('select, input, .sw-del')) return;
      if (opened && opened !== r) close(opened);
      row = r; startX = e.clientX; startY = e.clientY; dx = 0; mode = '';
    });
    container.addEventListener('pointermove', e => {
      if (!row) return;
      const mx = e.clientX - startX, my = e.clientY - startY;
      if (!mode) { if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.4) mode = 'x'; else if (Math.abs(my) > 8) { mode = 'y'; row = null; return; } else return; }
      const base = opened === row ? -W : 0;
      dx = Math.max(-W * 1.6, Math.min(0, base + mx));
      set(row, dx, false);
      e.preventDefault();
    }, { passive: false });
    const end = () => {
      if (!row) return;
      const r = row; row = null;
      if (mode !== 'x') return;
      if (dx < -W * 1.35) { set(r, -container.clientWidth, true); setTimeout(() => onDelete(r.dataset.id, r), 160); return; }
      if (dx < -W / 2) { set(r, -W, true); opened = r; } else close(r);
      r._swiped = Date.now();
    };
    container.addEventListener('pointerup', end);
    container.addEventListener('pointercancel', end);
    // Un deslizamiento no cuenta como toque (no abre la edición)
    container.addEventListener('click', e => {
      const del = e.target.closest('.sw-del');
      if (del) { e.stopPropagation(); const r = del.closest(selector); onDelete(r.dataset.id, r); return; }
      const r = e.target.closest(selector);
      if (r && r._swiped && Date.now() - r._swiped < 350) { e.stopPropagation(); e.preventDefault(); }
      else if (opened && r !== opened) close(opened);
    }, true);
  }
  root.Swipe = { attach };
})(window);
