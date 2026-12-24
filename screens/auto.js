// Pantalla «Por revisar»: los pagos con Apple Pay que llegan solos esperan aquí a que confirmes su categoría.
// Hasta entonces no cuentan en el resumen. Deslizar a la izquierda borra el pago.
(() => {
  const G = window.Gastos;
  const P = window.Planner;
  const { esc, eur } = G;

  function render(el) {
    const list = P.pendingList(G.state.expenses);
    el.innerHTML = `
      <div class="screen-title">Por revisar</div>
      <div class="lst">${list.map(p => `<div class="sw-row" data-id="${esc(p.id)}"><button class="sw-del" type="button" aria-label="Borrar"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/></svg></span></button>
        <div class="sw-body pend">
          <span class="dot" style="background:${G.colorOf(p.category)}"></span>
          <div class="tx"><b>${esc(p.merchant)}</b>
            <select data-cat="${esc(p.id)}" aria-label="Categoría de ${esc(p.merchant)}">${G.CATEGORIES.map(c => `<option ${c === p.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
          <span class="ma">${eur(p.amount)}</span>
          <button class="check" type="button" data-confirm="${esc(p.id)}" aria-label="Aceptar ${esc(p.merchant)}">✓</button>
        </div></div>`).join('') || '<p class="empty-msg">Todo al día. Los pagos nuevos aparecerán aquí.</p>'}</div>
      ${list.length ? '<p class="hint center">Elige la categoría y acepta con ✓. Desliza a la izquierda para borrar.</p>' : ''}`;

    window.Swipe.attach(el, '.sw-row', (id, row) => {
      window.Anim.remove(row, () => { G.state.expenses = G.state.expenses.filter(x => x.id !== id); G.save(); G.render(); G.toast('Pago borrado'); });
    });
    el.onclick = e => {
      const ok = e.target.closest('[data-confirm]');
      if (!ok) return;
      const sel = el.querySelector(`[data-cat="${ok.dataset.confirm}"]`);
      const next = P.confirmPending(G.state.expenses, ok.dataset.confirm, sel && sel.value);
      const done = next.find(x => x.id === ok.dataset.confirm);
      // La categoría confirmada vale para todos los gastos de ese comercio
      G.state.expenses = done ? P.setMerchantCategory(next, done.merchant, done.category) : next;
      G.save(); G.render(); G.toast('Pago apuntado');
    };
  }

  G.register('auto', { render });
})();
