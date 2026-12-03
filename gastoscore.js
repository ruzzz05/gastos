// Gastos y suscripciones (sin DOM ni red). Se prueba en apps/gastos/tests.
// Fechas como texto 'AAAA-MM-DD'; importes en euros.
(function (root) {
  // ---------- fechas (en UTC para que no cambien con la zona horaria)
  const toUTC = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const fromUTC = t => new Date(t).toISOString().slice(0, 10);
  const DAY = 86400000;

  const addDays = (s, n) => fromUTC(toUTC(s) + n * DAY);
  const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / DAY);

  // Suma meses conservando el día; si el mes destino es más corto, usa su último día.
  function addMonths(s, n) {
    const [y, m, d] = s.split('-').map(Number);
    const total = (y * 12 + (m - 1)) + n;
    const ny = Math.floor(total / 12), nm = total % 12;
    const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    return fromUTC(Date.UTC(ny, nm, Math.min(d, last)));
  }

  // ---------- coste de una suscripción
  const round2 = n => Math.round(n * 100) / 100;
  const PER_YEAR = { week: 52, month: 12, year: 1 };
  const yearlyCost = sub => round2(sub.amount * PER_YEAR[sub.period]);
  const monthlyCost = sub => round2(yearlyCost(sub) / 12);

  // Activa = no pausada y, si tiene fecha de fin ("until", último día vigente), todavía no terminada.
  const isActive = (sub, today) => !sub.paused && !(sub.until && today && sub.until < today);

  function subscriptionTotals(subs, today) {
    const active = subs.filter(s => isActive(s, today));
    return {
      monthly: round2(active.reduce((t, s) => t + monthlyCost(s), 0)),
      yearly: round2(active.reduce((t, s) => t + yearlyCost(s), 0)),
      count: active.length
    };
  }

  // ---------- próximo cobro
  // Primer cobro que cae hoy o después. Siempre se calcula desde el anchor (no encadenando) para
  // que un 31 de enero vuelva a ser 31 en marzo aunque febrero sea más corto.
  function chargeAt(sub, k) {
    if (sub.period === 'week') return addDays(sub.anchor, 7 * k);
    return addMonths(sub.anchor, (sub.period === 'year' ? 12 : 1) * k);
  }

  // null si el siguiente cobro cae después de la fecha de fin.
  function nextCharge(sub, today) {
    const d = rawNextCharge(sub, today);
    return sub.until && d > sub.until ? null : d;
  }

  function rawNextCharge(sub, today) {
    if (sub.anchor >= today) return sub.anchor;
    const gap = daysBetween(sub.anchor, today);
    let k = Math.max(0, Math.floor(gap / (sub.period === 'week' ? 7 : sub.period === 'year' ? 366 : 31)) - 1);
    while (chargeAt(sub, k) < today) k++;
    return chargeAt(sub, k);
  }

  // Cobros de las suscripciones activas en los próximos `within` días, del más cercano al más lejano.
  function upcomingCharges(subs, today, within) {
    return subs
      .filter(s => !s.paused)
      .map(sub => { const date = nextCharge(sub, today); return date && { sub, date, days: daysBetween(today, date) }; })
      .filter(u => u && u.days <= within)
      .sort((a, b) => a.days - b.days || a.sub.name.localeCompare(b.sub.name, 'es'));
  }

  // Cobros que quedan desde hoy hasta la fecha de fin. null si no tiene fecha de fin.
  function remainingCharges(sub, today) {
    if (!sub.until) return null;
    let n = 0;
    for (let d = nextCharge(sub, today); d && n < 1000; d = nextCharge(sub, addDays(d, 1))) n++;
    return n;
  }

  // ---------- cobros de suscripciones que se apuntan solos como gasto
  const near = (a, b) => Math.abs(daysBetween(a, b)) <= 3;
  const sameAmount = (a, b) => Math.abs(a - b) < 0.005;

  // Cobros pendientes de apuntar: los que caen entre la última vez que se miró (sub.lastGen) y hoy.
  // La primera vez (sin lastGen) solo cuenta hoy, para no llenar el historial. Un cobro ya generado y
  // borrado a mano no vuelve (se mira siempre desde lastGen). Si ya hay un pago real (otro origen)
  // del mismo comercio e importe cerca de esa fecha, no se duplica. Devuelve los gastos nuevos, las
  // suscripciones actualizadas y si algo cambió.
  function dueCharges(subs, expenses, today) {
    const out = [];
    let changed = false;
    const updated = subs.map(sub => {
      const lower = sub.lastGen || addDays(today, -1);
      const dates = [];
      if (!sub.paused) {
        for (let k = 0; k < 2000; k++) {
          const d = chargeAt(sub, k);
          if (d > today) break;
          if (d > lower && (!sub.until || d <= sub.until)) dates.push(d);
        }
      }
      const key = merchantKey(sub.name);
      dates.forEach(d => {
        const real = expenses.some(e => e.source !== 'sub' && key && fold(e.merchant || '').includes(key) && sameAmount(e.amount, sub.amount) && near(e.date, d));
        if (!real) out.push({ id: 'sub-' + sub.id + '-' + d, amount: sub.amount, merchant: sub.name, date: d, category: 'Suscripciones', source: 'sub' });
      });
      // lastGen avanza al generar, la primera vez y si está pausada (para que al reanudar no haya atrasos)
      if (dates.length || !sub.lastGen || (sub.paused && sub.lastGen < today)) {
        if (sub.lastGen === today) return sub;
        changed = true;
        return { ...sub, lastGen: today };
      }
      return sub;
    });
    return { expenses: out, subs: updated, changed };
  }

  // Si llega un pago real de una suscripción y ya se había apuntado su cobro automático, se quita el automático.
  function withoutAutoCharge(expenses, incoming, subs) {
    const sub = matchSubscription(incoming, subs);
    if (!sub) return expenses;
    const i = expenses.findIndex(e => e.source === 'sub' && e.id.startsWith('sub-' + sub.id + '-') && sameAmount(e.amount, incoming.amount) && near(e.date, incoming.date));
    return i < 0 ? expenses : expenses.filter((e, j) => j !== i);
  }

  // Cambia la fecha de un gasto ('AAAA-MM-DD'). null si la fecha no existe o el gasto no se encuentra.
  function setExpenseDate(expenses, id, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || fromUTC(Date.parse(date)) !== date) return null;
    if (!expenses.some(e => e.id === id)) return null;
    return expenses.map(e => e.id === id ? { ...e, date } : e);
  }

  // ---------- datos para los gráficos
  const daysInMonth = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const shiftMonth = (month, n) => addMonths(month + '-01', n).slice(0, 7);

  // Total gastado cada día del mes (posición 0 = día 1).
  function dailySeries(expenses, month) {
    const out = Array(daysInMonth(month)).fill(0);
    expenses.forEach(e => { if (e.date.startsWith(month)) out[Number(e.date.slice(8, 10)) - 1] += e.amount; });
    return out.map(round2);
  }

  // Los últimos n meses (el último es `month`), con 0 si no hubo gastos.
  function lastMonths(expenses, month, n) {
    return Array.from({ length: n }, (_, i) => {
      const m = shiftMonth(month, i - (n - 1));
      return { month: m, total: round2(expenses.filter(e => e.date.startsWith(m)).reduce((t, e) => t + e.amount, 0)) };
    });
  }

  // Cobros de suscripciones que caen en el mes (activas, sin pasar de su fecha de fin).
  function chargesInMonth(subs, month) {
    const start = month + '-01', end = month + '-' + String(daysInMonth(month)).padStart(2, '0');
    const out = [];
    subs.filter(s => !s.paused).forEach(sub => {
      for (let d = nextCharge(sub, start); d && d <= end; d = nextCharge(sub, addDays(d, 1))) out.push({ sub, date: d });
    });
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.sub.name.localeCompare(b.sub.name, 'es'));
  }

  // Suscripciones del mes en curso: total cobrado/previsto y lo que falta. Un cobro de hoy ya está
  // apuntado como gasto (applySubs), así que "falta" son los cobros posteriores a hoy.
  function subsMonthTotals(subs, today) {
    const charges = chargesInMonth(subs, today.slice(0, 7));
    const pendingList = charges.filter(c => c.date > today);
    const sum = list => round2(list.reduce((t, c) => t + Number(c.sub.amount), 0));
    return { total: sum(charges), pending: sum(pendingList), count: charges.length, pendingCount: pendingList.length };
  }

  // Cuánto se habrá gastado a final de mes si sigue el ritmo actual.
  function projectMonth(total, today) {
    const day = Number(today.slice(8, 10));
    return round2(total / day * daysInMonth(today.slice(0, 7)));
  }

  // ---------- nombres de comercios
  const fold = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // "NETFLIX.COM AMSTERDAM" -> "netflixcom amsterdam" -> primera palabra relevante sin dominio
  const merchantKey = s => fold(s).replace(/\.(com|es|net|org)\b/g, '').replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/)[0] || '';

  // ¿A qué suscripción corresponde este gasto? Por el nombre del comercio.
  function matchSubscription(expense, subs) {
    const text = fold(expense.merchant || '');
    return subs.find(s => { const k = merchantKey(s.name); return k && text.includes(k); }) || null;
  }

  // ---------- detectar suscripciones en los gastos
  const median = arr => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const periodOf = days => (days >= 6 && days <= 8 ? 'week' : days >= 27 && days <= 33 ? 'month' : days >= 358 && days <= 372 ? 'year' : null);

  // Gastos del mismo comercio que se repiten con importe parecido y a intervalos regulares.
  function detectSubscriptions(expenses, subs) {
    const known = new Set(subs.map(s => merchantKey(s.name)));
    const groups = new Map();
    expenses.forEach(e => {
      const k = merchantKey(e.merchant || '');
      if (!k || known.has(k)) return;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    });
    const found = [];
    groups.forEach(list => {
      if (list.length < 2) return;
      list.sort((a, b) => a.date.localeCompare(b.date));
      const mid = median(list.map(e => e.amount));
      if (!list.every(e => Math.abs(e.amount - mid) <= mid * 0.1)) return;
      const gaps = list.slice(1).map((e, i) => daysBetween(list[i].date, e.date));
      const period = periodOf(median(gaps));
      if (!period) return;
      const last = list[list.length - 1];
      const anchor = period === 'week' ? addDays(last.date, 7) : addMonths(last.date, period === 'year' ? 12 : 1);
      found.push({ name: last.merchant.trim(), amount: last.amount, period, anchor, count: list.length });
    });
    return found.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));
  }

  // ---------- entrada automática (Atajos de iOS escribe en la bandeja)
  // "1.234,56" -> 1234.56; "12,50 €" -> 12.5; "3.5" -> 3.5; "-4,00" -> 4. null si no es un importe.
  function parseAmount(text) {
    let t = String(text == null ? '' : text).replace(/[^\d.,-]/g, '').replace(/^-/, '');
    if (!/\d/.test(t)) return null;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if ((t.match(/\./g) || []).length > 1) t = t.replace(/\./g, '');
    const n = parseFloat(t);
    return n > 0 ? round2(n) : null;
  }

  // Fecha (AAAA-MM-DD) y hora (HH:MM) en la zona horaria del dispositivo
  const pad2 = n => String(n).padStart(2, '0');
  function localParts(ts) {
    const d = new Date(ts);
    return { date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}` };
  }
  const isTime = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

  const newId = () => Math.random().toString(36).slice(2, 10);

  function parseInbox(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const amount = parseAmount(raw.amount);
    if (amount === null) return null;
    const merchant = String(raw.merchant || '').trim() || 'Pago con tarjeta';
    const ts = Number.isFinite(Number(raw.ts)) ? Number(raw.ts) : Date.now();
    const when = localParts(ts);
    return { id: newId(), amount, merchant, date: when.date, time: when.time, category: guessCategory(merchant), source: 'auto' };
  }

  // ---------- categorías
  const CATEGORY_WORDS = {
    Supermercado: ['mercadona', 'carrefour', 'lidl', 'aldi', 'dia ', 'eroski', 'consum', 'alcampo', 'supermercado'],
    Suscripciones: ['netflix', 'spotify', 'hbo', 'disney', 'prime video', 'youtube', 'apple.com', 'icloud', 'dazn', 'openai', 'chatgpt', 'adobe'],
    Transporte: ['renfe', 'uber', 'cabify', 'gasolinera', 'repsol', 'cepsa', 'bp ', 'metro', 'emt', 'bolt'],
    Restaurantes: ['restaurante', 'mcdonald', 'burger', 'telepizza', 'glovo', 'just eat', 'uber eats', 'starbucks', 'cafe']
  };

  function guessCategory(merchant) {
    const text = fold(merchant) + ' ';
    const hit = Object.keys(CATEGORY_WORDS).find(c => CATEGORY_WORDS[c].some(w => text.includes(w)));
    return hit || 'Otros';
  }

  // ---------- categoría recordada por comercio
  // Mismo comercio = mismo nombre sin mirar mayúsculas, acentos ni espacios de más. Los nombres que pone
  // la app cuando no se escribe comercio no son un comercio ('').
  const GENERIC = ['gasto', 'pago con tarjeta'];
  const merchantId = name => { const id = fold(name == null ? '' : name).trim().replace(/\s+/g, ' '); return GENERIC.includes(id) ? '' : id; };

  // La categoría que el usuario dio al comercio: la de su gasto más reciente ya confirmado (a igual fecha,
  // el primero de la lista). No cuentan los cobros automáticos de suscripciones. null si no hay o ya no existe.
  function rememberedCategory(expenses, merchant, categories) {
    const id = merchantId(merchant);
    if (!id) return null;
    let last = null;
    expenses.forEach(e => { if (!e.pending && e.source !== 'sub' && merchantId(e.merchant) === id && (!last || e.date > last.date)) last = e; });
    return last && categories.includes(last.category) ? last.category : null;
  }

  // Pone la categoría a todos los gastos del comercio (de cualquier mes), menos a los cobros automáticos
  // de suscripciones, que siguen siendo suscripciones.
  function setMerchantCategory(expenses, merchant, category) {
    const id = merchantId(merchant);
    if (!id) return expenses;
    return expenses.map(e => e.source !== 'sub' && merchantId(e.merchant) === id && e.category !== category ? { ...e, category } : e);
  }

  // Un pago que llega de un comercio ya conocido entra con su categoría y sin esperar revisión.
  function applyRemembered(expenses, incoming, categories) {
    const category = rememberedCategory(expenses, incoming.merchant, categories);
    if (!category) return incoming;
    const { pending, ...rest } = incoming;
    return { ...rest, category };
  }

  // ---------- resumen del mes ('AAAA-MM')
  function monthSummary(expenses, month) {
    const inMonth = expenses.filter(e => e.date.startsWith(month));
    const by = new Map();
    inMonth.forEach(e => by.set(e.category, (by.get(e.category) || 0) + e.amount));
    return {
      total: round2(inMonth.reduce((t, e) => t + e.amount, 0)),
      byCategory: [...by].map(([category, total]) => ({ category, total: round2(total) })).sort((a, b) => b.total - a.total)
    };
  }


  // ---------- Presupuesto, meses, categorías y exportar ----------
  const DEFAULT_MONTH_BUDGET = 1000;

  // Los pagos que llegan solos (Apple Pay) esperan a que los revises: no cuentan hasta confirmarlos.
  const confirmed = list => list.filter(e => !e.pending);
  const pendingList = list => list.filter(e => e.pending);
  function confirmPending(list, id, category) {
    if (!list.some(e => e.id === id)) return list;
    return list.map(e => { if (e.id !== id) return e; const { pending, ...rest } = e; return { ...rest, category: category || e.category }; });
  }

  // Cifras de un mes ('AAAA-MM') frente a un presupuesto. today = 'AAAA-MM-DD'.
  function monthStats(expenses, month, budget, today) {
    const spent = round2(sumOf(confirmed(expenses).filter(e => e.date.startsWith(month))));
    const total = daysInMonth(month), current = today.startsWith(month);
    const days = current ? Number(today.slice(8, 10)) : total;
    return {
      spent, left: round2(budget - spent), pct: budget > 0 ? Math.min(100, round2(spent / budget * 100)) : 0, over: spent > budget,
      days, perDay: round2(spent / days), forecast: current ? round2(spent / days * total) : null,
      closed: !current, restDays: current ? total - days : 0
    };
  }
  const sumOf = list => list.reduce((t, e) => t + e.amount, 0);

  const SHORT_MONTH = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  // Gastos agrupados por día, del más reciente al más antiguo: Hoy, Ayer o "12 nov".
  function groupByDay(expenses, today) {
    const by = new Map();
    confirmed(expenses).forEach(e => { if (!by.has(e.date)) by.set(e.date, []); by.get(e.date).push(e); });
    return [...by.keys()].sort().reverse().map(date => ({
      date, items: by.get(date), total: round2(sumOf(by.get(date))),
      label: date === today ? 'Hoy' : date === addDays(today, -1) ? 'Ayer' : `${Number(date.slice(8, 10))} ${SHORT_MONTH[Number(date.slice(5, 7)) - 1]}`
    }));
  }

  // Gasto confirmado de un mes por categoría (las de la lista y las que tengan gasto), del que más al que menos,
  // con su parte del total del mes en %.
  function categoryTotals(expenses, month, categories) {
    const spent = {};
    confirmed(expenses).filter(e => e.date.startsWith(month)).forEach(e => { spent[e.category] = (spent[e.category] || 0) + e.amount; });
    const total = Object.values(spent).reduce((a, b) => a + b, 0);
    return [...new Set([...categories, ...Object.keys(spent)])]
      .map(category => ({ category, spent: round2(spent[category] || 0), pct: total > 0 ? Math.round((spent[category] || 0) / total * 100) : 0 }))
      .sort((a, b) => b.spent - a.spent || a.category.localeCompare(b.category, 'es'));
  }

  // Texto CSV (separado por ;, con coma decimal) para abrirlo en una hoja de cálculo en español.
  const csvField = v => (/[";\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  function toCSV(expenses) {
    const rows = confirmed(expenses).map(e => [e.date, csvField(e.merchant), csvField(e.category), e.amount.toFixed(2).replace('.', ',')].join(';'));
    return ['fecha;comercio;categoria;importe', ...rows].join('\n');
  }


  // La dirección con la que el Atajo de iOS abre la app: ?pago=12,50&comercio=Mercadona.
  // Devuelve un gasto por revisar (pending) o null si no trae un pago válido.
  function fromQuery(search, now) {
    let q; try { q = new URLSearchParams(search); } catch (e) { return null; }
    if (!q.has('pago')) return null;
    const e = parseInbox({ amount: q.get('pago'), merchant: q.get('comercio') || '', ts: now });
    return e ? { ...e, pending: true } : null;
  }


  // ---------- categorías propias
  const MAX_CAT = 24;
  // Devuelve la lista con la categoría nueva al final, o null si está vacía, es demasiado larga o ya existe.
  function addCategory(cats, name) {
    const n = String(name || '').trim();
    if (!n || n.length > MAX_CAT || cats.some(c => fold(c) === fold(n))) return null;
    return [...cats, n];
  }
  // Quita una categoría: sus gastos pasan a 'Otros'. 'Otros' no se puede quitar.
  function removeCategory(cats, expenses, name) {
    if (name === 'Otros' || !cats.includes(name)) return null;
    return {
      categories: cats.filter(c => c !== name),
      expenses: expenses.map(e => e.category === name ? { ...e, category: 'Otros' } : e)
    };
  }

  const DEFAULT_CATEGORIES = ['Supermercado', 'Restaurantes', 'Transporte', 'Suscripciones', 'Ocio', 'Salud', 'Hogar', 'Otros'];

  // La copia de la nube (texto JSON) -> datos válidos { expenses, subs, budget, categories }, o null si no es un objeto.
  // Descarta gastos y suscripciones mal formados y garantiza que existe 'Otros'.
  function parseCloudState(json) {
    let v; try { v = JSON.parse(json); } catch (e) { return null; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const str = x => typeof x === 'string' && x !== '';
    const okExpense = e => e && str(e.id) && str(e.date) && Number.isFinite(e.amount) && typeof e.category === 'string';
    const okSub = s => s && str(s.id) && str(s.name) && Number.isFinite(s.amount);
    let categories = Array.isArray(v.categories) ? v.categories.filter(str) : DEFAULT_CATEGORIES.slice();
    if (!categories.includes('Otros')) categories = [...categories, 'Otros'];
    return {
      expenses: Array.isArray(v.expenses) ? v.expenses.filter(okExpense) : [],
      subs: Array.isArray(v.subs) ? v.subs.filter(okSub) : [],
      budget: v.budget > 0 ? v.budget : DEFAULT_MONTH_BUDGET,
      categories,
      removed: Array.isArray(v.removed) ? v.removed.filter(str) : []
    };
  }

  // ---------- dos dispositivos con la misma cuenta
  // Lista de ids borrados (gastos y suscripciones), para que al fusionar no vuelvan desde el otro
  // dispositivo. Se apuntan los que había antes y ya no están, y se olvidan los que vuelven a estar.
  const MAX_REMOVED = 1000;
  function trackRemoved(removed, beforeIds, afterIds) {
    const now = new Set(afterIds);
    const out = (removed || []).filter(id => !now.has(id));
    const seen = new Set(out);
    beforeIds.forEach(id => { if (!now.has(id) && !seen.has(id)) { seen.add(id); out.push(id); } });
    return out.slice(-MAX_REMOVED);
  }

  // Junta la copia del móvil y la de la nube: se quedan los gastos y suscripciones de las dos, menos
  // lo borrado en cualquiera. Si algo está en las dos, y para el presupuesto y las categorías, gana la
  // copia más nueva (remoteNewer = la de la nube).
  function mergeStates(local, remote, remoteNewer) {
    const [win, lose] = remoteNewer ? [remote, local] : [local, remote];
    const removed = trackRemoved([...(lose.removed || []), ...(win.removed || [])], [], []);
    const gone = new Set(removed);
    const union = key => {
      const mine = new Set(win[key].map(x => x.id));
      return [...win[key], ...lose[key].filter(x => !mine.has(x.id))].filter(x => !gone.has(x.id));
    };
    const categories = win.categories;
    const expenses = union('expenses')
      .map(e => categories.includes(e.category) ? e : { ...e, category: 'Otros' })
      .map((e, i) => [e, i]).sort((a, b) => b[0].date.localeCompare(a[0].date) || a[1] - b[1]).map(p => p[0]);
    return { expenses, subs: union('subs'), budget: win.budget, categories, removed };
  }

  // ---------- buzón de pagos de Apple Pay
  // Cada cuenta tiene su buzón (users/{uid}/gastosInbox) con su clave, que va en su Atajo. La cuenta
  // dueña (config.js) recoge además el buzón antiguo común (gastosInbox), para que su Atajo de siempre siga valiendo.
  const canCollectInbox = (ownerUid, uid) => !!ownerUid && ownerUid === uid;
  const inboxSources = (ownerUid, uid) => [`users/${uid}/gastosInbox`, ...(canCollectInbox(ownerUid, uid) ? ['gastosInbox'] : [])];

  const isInboxKey = k => typeof k === 'string' && /^[0-9a-f]{24}$/.test(k);
  // 12 bytes al azar -> clave de 24 caracteres
  const inboxKeyFrom = bytes => Array.from(bytes).slice(0, 12).map(b => (b & 255).toString(16).padStart(2, '0')).join('');

  // Lo que se pega en el Atajo: el texto (con las variables Importe y Comercio) y la dirección a la que se envía.
  const shortcutBody = key => `{"fields":{"k":{"stringValue":"${key}"},"amount":{"stringValue":"[Importe]"},"merchant":{"stringValue":"[Comercio]"}}}`;
  const shortcutUrl = (projectId, uid, apiKey) => `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${uid}/gastosInbox?key=${apiKey}`;

  // Corrige un gasto: importe, nombre y fecha. null si algo no es válido o el gasto no existe.
  function editExpense(expenses, id, patch) {
    const merchant = String(patch.merchant == null ? '' : patch.merchant).trim();
    if (!(Number.isFinite(patch.amount) && patch.amount > 0) || !merchant) return null;
    const dated = setExpenseDate(expenses, id, patch.date);
    if (!dated) return null;
    // time: 'HH:MM' la cambia; vacío la quita; sin el campo se deja como estaba
    if (patch.time && !isTime(patch.time)) return null;
    return dated.map(e => {
      if (e.id !== id) return e;
      const out = { ...e, amount: round2(patch.amount), merchant };
      if ('time' in patch) { if (patch.time) out.time = patch.time; else delete out.time; }
      return out;
    });
  }

  // Un documento del buzón de Firestore (gastosInbox/{id}, escrito por el Atajo) -> gasto, o null si no vale.
  // El id sale del documento para que importarlo dos veces no lo duplique. Si la categoría se adivina por
  // el comercio entra ya apuntado; si no ('Otros') queda por revisar.
  function fromInboxDoc(doc) {
    const f = doc && doc.fields, name = doc && doc.name;
    if (!f || typeof name !== 'string') return null;
    const val = x => x && (x.stringValue !== undefined ? x.stringValue : x.integerValue);
    const ts = Date.parse(doc.createTime);
    const e = parseInbox({ amount: val(f.amount), merchant: val(f.merchant) || '', ts: Number.isFinite(ts) ? ts : Date.now() });
    if (!e) return null;
    const out = { ...e, id: 'in-' + name.split('/').pop() };
    return out.category === 'Otros' ? { ...out, pending: true } : out;
  }

  // 1234.5 -> "1.234,50 €" (con punto de miles también desde 4 cifras)
  function euros(n, decimals) {
    const neg = n < 0, fixed = Math.abs(n).toFixed(decimals), [int, dec] = fixed.split('.');
    const out = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec ? ',' + dec : '');
    return (neg && Number(fixed) !== 0 ? '-' : '') + out + ' €';
  }

  const api = {
    DEFAULT_MONTH_BUDGET, DEFAULT_CATEGORIES, parseCloudState, dueCharges, withoutAutoCharge, setExpenseDate, euros, fromQuery, fromInboxDoc, addCategory, removeCategory, confirmed, pendingList, confirmPending, monthStats, groupByDay, categoryTotals, toCSV,
    isActive, remainingCharges, daysInMonth, shiftMonth, dailySeries, lastMonths, chargesInMonth, subsMonthTotals, projectMonth,
    localParts, isTime, addDays, addMonths, daysBetween, yearlyCost, monthlyCost, subscriptionTotals, nextCharge, upcomingCharges,
    merchantKey, matchSubscription, detectSubscriptions, parseAmount, parseInbox, guessCategory, monthSummary, newId,
    rememberedCategory, setMerchantCategory, applyRemembered,
    trackRemoved, mergeStates, canCollectInbox, editExpense,
    inboxSources, isInboxKey, inboxKeyFrom, shortcutBody, shortcutUrl
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Planner = Object.assign(root.Planner || {}, api);
})(typeof window !== 'undefined' ? window : globalThis);
