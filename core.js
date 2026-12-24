// Núcleo de la interfaz de Gastos: datos guardados en el móvil, navegación, mes que se está viendo,
// hoja inferior y avisos. Cada pantalla se registra con Gastos.register(nombre, { render }).
(() => {
  const P = window.Planner;
  const KEY = 'gastos.v1';
  const NAMES = ['resumen', 'subs', 'auto', 'ajustes'];
  const CAT_COLORS = { Supermercado: '#2FB67C', Restaurantes: '#F2784B', Transporte: '#4C8DF6', Suscripciones: '#9B6BF2', Ocio: '#F2B134', Salud: '#25B5C9', Hogar: '#E5658F', Otros: '#8A94A0' };

  const EXTRA_COLORS = ['#7BC043', '#D9534F', '#5C6BC0', '#26A69A', '#AB47BC', '#8D6E63'];

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = n => P.euros(n, 2);
  const eur0 = n => P.euros(n, 0);
  const isoOf = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const todayISO = () => isoOf(new Date());

  function load() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* datos rotos: se empieza de cero */ }
    s = s || {};
    const categories = Array.isArray(s.categories) && s.categories.includes('Otros') ? s.categories : P.DEFAULT_CATEGORIES.slice();
    return {
      expenses: Array.isArray(s.expenses) ? s.expenses : [],
      subs: Array.isArray(s.subs) ? s.subs : [],
      budget: s.budget > 0 ? s.budget : P.DEFAULT_MONTH_BUDGET,
      categories,
      removed: Array.isArray(s.removed) ? s.removed : [],   // ids borrados, para fusionar con otro dispositivo
      updatedAt: s.updatedAt || 0
    };
  }
  const idsOf = s => [...s.expenses, ...s.subs].map(x => x.id);

  let cloudDone;
  const screens = {};
  let current = null;
  let toastTimer;
  let backTo = 'resumen';
  let lastIds = [];   // ids de gastos y suscripciones en el último guardado
  const now = new Date();
  const view = { y: now.getFullYear(), m: now.getMonth(), tab: 0 };   // mes que se enseña y pestaña del resumen

  const G = window.Gastos = {
    // Se cumple cuando la nube ya se ha leído (o ha fallado): el buzón de pagos espera a esto para no pisar datos
    cloudReady: new Promise(r => { cloudDone = r; }), cloudDone: () => cloudDone(),
    state: load(), $, esc, eur, eur0, todayISO, isoOf, CAT_COLORS, view,
    get CATEGORIES() { return G.state.categories; },
    // Las categorías propias toman un color de la rueda según su posición
    colorOf: c => CAT_COLORS[c] || EXTRA_COLORS[Math.max(0, G.state.categories.indexOf(c)) % EXTRA_COLORS.length],
    viewMonth: () => `${view.y}-${String(view.m + 1).padStart(2, '0')}`,
    isCurrentMonth: () => G.viewMonth() === todayISO().slice(0, 7),

    // touch:false = guardar sin cambiar la fecha de modificación ni avisar a la nube (datos que vienen de ella)
    save(opts) {
      const touch = !(opts && opts.touch === false);
      // Lo que había y ya no está se apunta como borrado (solo si el cambio es del usuario)
      const ids = idsOf(G.state);
      if (touch) { G.state.updatedAt = Math.max(Date.now(), G.state.updatedAt + 1); G.state.removed = P.trackRemoved(G.state.removed, lastIds, ids); }
      lastIds = ids;
      try { localStorage.setItem(KEY, JSON.stringify(G.state)); } catch (e) { G.toast('No se pudo guardar en el móvil'); }
      G.updateBadge();
      if (touch && G.onSave) G.onSave();
    },

    // Deja los datos del móvil como nuevos (otra cuenta ha entrado)
    reset() { try { localStorage.removeItem(KEY); } catch (e) { /* sin almacenamiento */ } Object.assign(G.state, load()); lastIds = idsOf(G.state); G.render(); },

    // Puntito del rayo con los pagos que esperan a que los revises
    updateBadge() {
      const b = document.querySelector('#dock [data-screen="auto"] .badge');
      if (!b) return;
      const n = P.pendingList(G.state.expenses).length;
      b.textContent = String(n);
      b.hidden = n === 0;
    },

    toast(msg, ms) {
      const t = $('toast');
      t.textContent = msg;
      window.Anim.toast(t, ms);
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2200);
    },

    openSheet(title, html) {
      $('sheet-title').textContent = title;
      $('sheet-body').innerHTML = html;
      $('sheet').classList.add('open');
      $('sheet').setAttribute('aria-hidden', 'false');
    },
    closeSheet() { $('sheet').classList.remove('open'); $('sheet').setAttribute('aria-hidden', 'true'); },

    register(name, screen) { screens[name] = screen; },

    go(name) {
      const prev = current;
      current = name;
      // Resumen y Suscripciones van en la barra de abajo; Por revisar y Ajustes se abren desde el resumen y tienen «volver»
      const sub = name === 'auto' || name === 'ajustes';
      if (sub && prev && prev !== name && prev !== 'auto' && prev !== 'ajustes') backTo = prev;
      $('back').hidden = !sub;
      $('open-settings').hidden = sub;
      NAMES.forEach(n => $('screen-' + n).classList.toggle('hidden', n !== name));
      document.querySelectorAll('#dock [data-screen]').forEach(b => b.classList.toggle('active', b.dataset.screen === name));
      G.render();
      const sc = document.querySelector('.scroller');
      if (sc) sc.scrollTop = 0;
      window.Anim.enter($('screen-' + name), window.Anim.direction(NAMES.indexOf(prev), NAMES.indexOf(name)));
      if (G.tabInd) G.tabInd.place();
    },

    render() { if (current && screens[current]) screens[current].render($('screen-' + current)); G.updateBadge(); },

    addExpense(e) {
      G.state.expenses = [e, ...G.state.expenses];
      G.save();
    },

    // Hoja para apuntar un gasto a mano
    openExpenseSheet() {
      const subs = G.state.subs;
      G.openSheet('Nuevo gasto', `
        <input id="ex-amount" class="field amount-in" type="text" inputmode="decimal" placeholder="0,00 €" autocomplete="off" aria-label="Importe">
        <input id="ex-merchant" class="field" type="text" placeholder="¿Dónde? (Mercadona, Cine…)" autocomplete="off" aria-label="Dónde">
        <div class="cats" id="ex-cats">${G.CATEGORIES.map(c => `<button type="button" data-cat="${esc(c)}"><i style="background:${G.colorOf(c)}"></i>${esc(c)}</button>`).join('')}</div>
        <div class="sheet-actions"><button id="ex-save" class="btn big" type="button">Guardar gasto</button></div>`);
      let cat = null, picked = false;   // picked: la ha tocado el usuario y ya no se cambia sola
      const mark = () => document.querySelectorAll('#ex-cats [data-cat]').forEach(b => b.classList.toggle('on', b.dataset.cat === cat));
      $('ex-cats').onclick = e => { const b = e.target.closest('[data-cat]'); if (b) { cat = b.dataset.cat; picked = true; mark(); } };
      // Se marca la categoría que ya tiene el comercio y, si es nuevo, la que sugiere su nombre
      $('ex-merchant').oninput = () => {
        if (picked) return;
        const name = $('ex-merchant').value, g = P.guessCategory(name);
        cat = P.rememberedCategory(G.state.expenses, name, G.CATEGORIES) || (g !== 'Otros' && G.CATEGORIES.includes(g) ? g : null);
        mark();
      };
      $('ex-save').onclick = () => {
        const amount = P.parseAmount($('ex-amount').value);
        if (amount === null) { G.toast('Escribe un importe'); return; }
        const merchant = $('ex-merchant').value.trim() || 'Gasto';
        const match = P.matchSubscription({ merchant }, subs);
        const guess = cat || (match ? 'Suscripciones' : P.guessCategory(merchant));
        const category = G.CATEGORIES.includes(guess) ? guess : 'Otros';
        // La categoría elegida (o la que ya tenía el comercio) vale para todos sus gastos, también los ya
        // apuntados. Una que solo sugiere el nombre no cambia nada de lo anterior.
        if (picked || P.rememberedCategory(G.state.expenses, merchant, G.CATEGORIES) === category) G.state.expenses = P.setMerchantCategory(G.state.expenses, merchant, category);
        const when = P.localParts(Date.now());
        G.addExpense({ id: P.newId(), amount, merchant, date: when.date, time: when.time, category, source: 'manual' });
        // El gasto es de hoy: se vuelve al mes actual para verlo
        const t = new Date(); view.y = t.getFullYear(); view.m = t.getMonth(); view.tab = 0;
        G.closeSheet(); G.go('resumen'); G.toast('Gasto guardado');
      };
      setTimeout(() => $('ex-amount').focus(), 50);
    },

    // Un pago nuevo de fuera: si ya estaba apuntado su cobro automático de suscripción, se quita ese.
    // Si el comercio ya tiene categoría, entra con ella sin pasar por revisión. Devuelve los pagos como quedaron.
    addIncoming(list) {
      let ex = G.state.expenses;
      const added = list.map(e => {
        const n = G.normalize(P.applyRemembered(ex, e, G.CATEGORIES));
        ex = [n, ...P.withoutAutoCharge(ex, e, G.state.subs)];
        return n;
      });
      G.state.expenses = ex;
      return added;
    },

    // Apunta como gasto los cobros de suscripciones que ya han tocado (una vez al abrir y al volver a la app)
    applySubs() {
      const r = P.dueCharges(G.state.subs, G.state.expenses, todayISO());
      if (!r.changed) return;
      const known = new Set(G.state.expenses.map(e => e.id));
      const fresh = r.expenses.filter(e => !known.has(e.id)).map(e => G.CATEGORIES.includes(e.category) ? e : { ...e, category: 'Otros' });
      G.state.subs = r.subs;
      G.state.expenses = [...fresh, ...G.state.expenses];
      G.save(); G.render();
      if (fresh.length) G.toast(fresh.length === 1 ? 'Suscripción apuntada: ' + fresh[0].merchant : fresh.length + ' suscripciones apuntadas');
    },

    // Un pago de fuera con una categoría que ya no existe pasa a 'Otros' y queda por revisar
    normalize(e) { return G.CATEGORIES.includes(e.category) ? e : { ...e, category: 'Otros', pending: true }; },

    // Un pago que llega con la dirección del Atajo (?pago=12,50&comercio=Mercadona) queda por revisar
    takePaymentFromUrl() {
      const e = P.fromQuery(location.search, Date.now());
      if (!e) return;
      const [added] = G.addIncoming([e]);
      G.save();
      try { history.replaceState(null, '', location.pathname); } catch (err) { /* sin historial */ }
      G.toast((added.pending ? 'Pago por revisar: ' : 'Pago apuntado: ') + e.merchant);
    },

    start() {
      $('sheet-close').onclick = G.closeSheet;
      $('sheet').addEventListener('click', e => { if (e.target === $('sheet')) G.closeSheet(); });
      document.querySelectorAll('#dock [data-screen]').forEach(b => { b.onclick = () => G.go(b.dataset.screen); });
      $('open-settings').onclick = () => G.go('ajustes');
      $('back').onclick = () => G.go(backTo);
      G.tabInd = window.Anim.indicator($('dock'), '[data-screen]');
      document.addEventListener('keydown', e => { if (e.key === 'Escape') G.closeSheet(); });
      $('dock-add').onclick = G.openExpenseSheet;
      G.takePaymentFromUrl();
      G.go('resumen');
      // ?nuevo=1 (el botón del widget) abre directamente la hoja de nuevo gasto
      if (new URLSearchParams(location.search).has('nuevo')) {
        try { history.replaceState(null, '', location.pathname); } catch (err) { /* sin historial */ }
        setTimeout(G.openExpenseSheet, 300);
      }
    }
  };
  lastIds = idsOf(G.state);
})();
