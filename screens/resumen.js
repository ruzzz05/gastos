// Pantalla Resumen: el círculo con lo que te queda del presupuesto, las tres cifras del mes y, debajo,
// Movimientos (por día), Categorías (frente a su presupuesto) y Evolución (barras diarias).
(() => {
  const G = window.Gastos;
  const P = window.Planner;
  const { $, esc, eur, eur0 } = G;

  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const ARROW_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>';
  const ARROW_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>';
  const monthKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;

  const movRow = e => `<div class="sw-row" data-id="${esc(e.id)}"><button class="sw-del" type="button" aria-label="Borrar"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/></svg></span></button>
    <div class="sw-body mv" data-edit="${esc(e.id)}">
    <span class="dot" style="background:${G.colorOf(e.category)}"></span>
    <div class="tx"><b>${esc(e.merchant)}</b><small>${e.time ? esc(e.time) + ' · ' : ''}${esc(e.category)}</small></div>
    <span class="ma">${eur(e.amount)}</span></div></div>`;

  // cat (opcional): solo los gastos de esa categoría
  function movementsView(month, today, cat) {
    const inMonth = G.state.expenses.filter(e => e.date.startsWith(month) && (!cat || e.category === cat));
    const groups = P.groupByDay(inMonth, today);
    if (!groups.length) return cat ? '<p class="empty-msg">Sin gastos de esta categoría este mes.</p>' : '<p class="empty-msg">Sin gastos este mes. Toca + para apuntar uno.</p>';
    return `<div class="lst">${groups.map(g => `<div class="dh"><span>${esc(g.label)}</span><span>${eur(g.total)}</span></div>${g.items.map(movRow).join('')}`).join('')}</div>`;
  }

  // Detalle de una categoría: los mismos movimientos por día, solo de ella, con botón para volver
  function categoryDetail(month, today, cat) {
    const total = P.categoryTotals(G.state.expenses, month, G.CATEGORIES).find(r => r.category === cat);
    return `<div class="cat-head"><button id="cat-back" class="ar" type="button" aria-label="Volver a las categorías">${ARROW_L}</button>
      <span class="dot" style="background:${G.colorOf(cat)}"></span><b>${esc(cat)}</b><span id="cat-total" class="ma">${eur(total ? total.spent : 0)}</span></div>
      ${movementsView(month, today, cat)}`;
  }

  function categoriesView(month) {
    const rows = P.categoryTotals(G.state.expenses, month, G.CATEGORIES);
    return `<div class="lst">${rows.map(r => `<div class="catrow" data-cat="${esc(r.category)}" role="button" tabindex="0">
      <span class="dot" style="background:${G.colorOf(r.category)}"></span>
      <div class="tx"><b><span>${esc(r.category)}</span><span>${eur(r.spent)} <small>${r.pct}%</small></span></b>
      <div class="p" style="--k:${G.colorOf(r.category)}"><i style="width:${r.pct}%"></i></div></div></div>`).join('')}</div>`;
  }

  // Tocar un gasto deja corregir importe, nombre, fecha y categoría (la categoría cambia en todos los gastos de ese comercio)
  function openEditDate(id) {
    const ex = G.state.expenses.find(x => x.id === id);
    if (!ex) return;
    G.openSheet('Editar gasto', `
      <input id="ed-amount" class="field amount-in" type="text" inputmode="decimal" autocomplete="off" aria-label="Importe" value="${esc(ex.amount.toFixed(2).replace('.', ','))}">
      <input id="ed-merchant" class="field" type="text" autocomplete="off" aria-label="Dónde" value="${esc(ex.merchant)}">
      <label class="lbl">Fecha<input id="ed-date" class="field" type="date" max="${esc(G.todayISO())}" value="${esc(ex.date)}"></label>
      <label class="lbl">Hora<input id="ed-time" class="field" type="time" value="${esc(ex.time || '')}"></label>
      <div class="cats" id="ed-cats">${G.CATEGORIES.map(c => `<button type="button" data-cat="${esc(c)}" class="${c === ex.category ? 'on' : ''}"><i style="background:${G.colorOf(c)}"></i>${esc(c)}</button>`).join('')}</div>
      <div class="sheet-actions"><button id="ed-save" class="btn big" type="button">Guardar</button></div>`);
    let cat = ex.category;
    $('ed-cats').onclick = e => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      cat = b.dataset.cat;
      document.querySelectorAll('#ed-cats [data-cat]').forEach(x => x.classList.toggle('on', x.dataset.cat === cat));
    };
    $('ed-save').onclick = () => {
      const amount = P.parseAmount($('ed-amount').value), merchant = $('ed-merchant').value.trim() || ex.merchant;
      if (amount === null) { G.toast('Escribe un importe'); return; }
      let list = P.editExpense(G.state.expenses, id, { amount, merchant, date: $('ed-date').value, time: $('ed-time').value });
      if (!list) { G.toast('Fecha u hora no válida'); return; }
      // Primero este gasto (por si no tiene comercio) y después los demás del mismo comercio
      if (cat !== ex.category) list = P.setMerchantCategory(list.map(x => x.id === id ? { ...x, category: cat } : x), merchant, cat);
      G.state.expenses = list; G.save(); G.closeSheet(); G.render(); G.toast('Gasto actualizado');
    };
  }

  function openMonthPicker() {
    const y = G.view.y, today = G.todayISO(), curKey = today.slice(0, 7);
    const cell = (name, m) => {
      const key = monthKey(y, m), future = key > curKey;
      const s = P.monthStats(G.state.expenses, key, G.state.budget, today);
      return `<button class="mc ${key === G.viewMonth() ? 'now' : ''} ${s.over ? 'over' : ''}" type="button" data-month="${m}" ${future ? 'disabled' : ''}>
        <b>${name.slice(0, 3)}</b><small>${future || !s.spent ? '—' : eur0(s.spent)}</small><span class="p"><i style="width:${future ? 0 : Math.round(s.pct)}%"></i></span></button>`;
    };
    G.openSheet('Elige un mes', `
      <div class="yr"><button class="ar" type="button" data-year="-1" aria-label="Año anterior">${ARROW_L}</button><span>${y}</span>
        <button class="ar" type="button" data-year="1" aria-label="Año siguiente" ${y >= Number(curKey.slice(0, 4)) ? 'disabled' : ''}>${ARROW_R}</button></div>
      <div class="mgrid">${MONTHS.map(cell).join('')}</div>
      <p class="hint center">En rojo, los meses que pasaron del presupuesto de ${eur0(G.state.budget)}.</p>`);
    $('sheet-body').onclick = e => {
      const yr = e.target.closest('[data-year]'), mo = e.target.closest('[data-month]');
      if (yr && !yr.disabled) { G.view.y += Number(yr.dataset.year); openMonthPicker(); }
      else if (mo && !mo.disabled) { G.view.m = Number(mo.dataset.month); G.view.tab = 0; G.closeSheet(); G.render(); }
    };
  }

  function deleteExpense(id, row) {
    const ex = G.state.expenses.find(x => x.id === id);
    if (!ex) return;
    window.Anim.remove(row, () => { G.state.expenses = G.state.expenses.filter(x => x.id !== id); G.save(); G.render(); G.toast('Borrado: ' + ex.merchant); });
  }

  // El círculo: un tramo por categoría (su parte del presupuesto) y el resto, gris
  function ringGradient(month, stats) {
    const rows = P.categoryTotals(G.state.expenses, month, G.CATEGORIES).filter(x => x.spent > 0).sort((a, b) => b.spent - a.spent);
    const total = Math.max(G.state.budget, rows.reduce((s, x) => s + x.spent, 0)) || 1;
    let at = 0; const stops = [];
    rows.forEach(x => { const w = x.spent / total * 100; stops.push(`${G.colorOf(x.category)} ${at.toFixed(2)}% ${(at + w).toFixed(2)}%`); at += w; });
    stops.push(`var(--soft2) ${at.toFixed(2)}% 100%`);
    return `conic-gradient(${stops.join(',')})`;
  }

  function render(el) {
    const today = G.todayISO(), month = G.viewMonth(), current = G.isCurrentMonth();
    const stats = P.monthStats(G.state.expenses, month, G.state.budget, today);
    const sub = stats.left < 0 ? 'te pasaste' : 'te quedan';
    const pend = P.pendingList(G.state.expenses).length;
    const content = [() => movementsView(month, today), () => (G.view.cat ? categoryDetail(month, today, G.view.cat) : categoriesView(month))][Math.min(G.view.tab, 1)]();

    el.innerHTML = `
      <div class="mnav">
        <button id="month-prev" class="ar" type="button" aria-label="Mes anterior">${ARROW_L}</button>
        <b id="month-label" role="button" tabindex="0" aria-label="Elegir mes">${MONTHS[G.view.m]} ${G.view.y}</b>
        <button id="month-next" class="ar" type="button" aria-label="Mes siguiente" ${current ? 'disabled' : ''}>${ARROW_R}</button>
      </div>
      ${current ? '' : '<button id="month-today" class="hoy" type="button">Volver a hoy</button>'}
      <div class="hero">
        <div class="tile ringtile"><div class="rw"><i class="ring ${stats.over ? 'over' : ''}" style="background:${ringGradient(month, stats)}"></i>
          <div><b id="ring-main" data-count="${Math.abs(stats.left)}" data-group="1" data-suffix=" €">${eur0(Math.abs(stats.left))}</b><small id="ring-sub">${sub}</small></div></div></div>
        <div class="statcol">
          <div class="tile dark"><small>gastado</small><b data-count="${stats.spent}" data-group="1" data-suffix=" €">${eur0(stats.spent)}</b></div>
          <div class="tile"><small>al día</small><b data-count="${stats.perDay}" data-group="1" data-suffix=" €">${eur0(stats.perDay)}</b></div>
        </div>
      </div>
      ${pend ? `<button id="go-pend" class="pendchip" type="button"><i></i>${pend} por revisar</button>` : ''}
      <div class="sgm" role="tablist">${['Movimientos', 'Categorías'].map((t, i) => `<button type="button" role="tab" data-view="${i}" aria-selected="${G.view.tab === i}" class="${G.view.tab === i ? 'on' : ''}">${t}</button>`).join('')}</div>
      ${content}`;

    window.Swipe.attach(el, '.sw-row', deleteExpense);
    const goMonth = k => { G.view.m += k; if (G.view.m < 0) { G.view.m = 11; G.view.y--; } else if (G.view.m > 11) { G.view.m = 0; G.view.y++; } G.view.tab = 0; G.view.cat = null; G.render(); };
    $('month-prev').onclick = () => goMonth(-1);
    $('month-next').onclick = () => { if (!G.isCurrentMonth()) goMonth(1); };
    $('month-label').onclick = openMonthPicker;
    $('month-label').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMonthPicker(); } };
    const hoy = $('month-today');
    if (hoy) hoy.onclick = () => { const t = new Date(); G.view.y = t.getFullYear(); G.view.m = t.getMonth(); G.view.tab = 0; G.render(); };
    el.onclick = e => {
      const v = e.target.closest('[data-view]'), ed = e.target.closest('[data-edit]');
      const cat = e.target.closest('[data-cat]'), back = e.target.closest('#cat-back');
      if (e.target.closest('#go-pend')) G.go('auto');
      else if (v) { G.view.tab = Number(v.dataset.view); G.view.cat = null; G.render(); }
      else if (back) { G.view.cat = null; G.render(); }
      else if (cat) { G.view.cat = cat.dataset.cat; G.render(); }
      else if (ed) openEditDate(ed.dataset.edit);
    };
  }

  G.register('resumen', { render });
})();
