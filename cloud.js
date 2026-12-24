// Copia de Gastos en Firebase, ligada a la cuenta con la que has iniciado sesión (shared/auth.js).
//   users/{uid}/gastos/data -> todos tus datos (gastos, suscripciones, presupuesto y categorías) en un solo documento
// Al abrir la app se lee la nube (1 lectura): si el móvil está vacío se recupera la copia; si las dos tienen datos
// distintos se juntan (Planner.mergeStates). Cada cambio se sube a los pocos segundos.
// Si falla (sin conexión, sin permisos…) la app sigue con los datos del móvil y lo reintenta luego.
import { firebaseConfig } from './shared/firebase-config.js';

const G = window.Gastos;
const P = window.Planner;
const S = window.SyncCore;
const M = window.MiAuth;
const PUSH_DELAY = 1500;
const OWNER_KEY = 'gastos.owner';          // uid de la cuenta a la que pertenecen los datos del móvil
const PENDING_KEY = 'pending-sync.gastos'; // hay cambios sin subir (lo mira auth.js al cerrar sesión)

const LAST_OK_KEY = 'gastos.lastOk';       // última vez que la nube y el móvil quedaron iguales

// Punto de sincronización de la cabecera (shared/syncbadge.js)
const badge = b => { if (window.SyncBadge) window.SyncBadge.set(b); };
const markOk = () => {
  const now = Date.now();
  try { localStorage.setItem(LAST_OK_KEY, String(now)); } catch (e) { /* sin almacenamiento */ }
  badge({ dirty: pending, error: '', syncing: false, lastSyncAt: now });
};

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* sin almacenamiento */ } }
};

let timer = null;
let pending = store.get(PENDING_KEY) === '1';
let connected = false;
let warned = false;

// Al cargar: el punto muestra ya la última sincronización conocida en este móvil
badge({ dirty: pending, lastSyncAt: Number(store.get(LAST_OK_KEY)) || 0 });

const uid = () => M.auth.currentUser.uid;
const docUrl = () => `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/users/${uid()}/gastos/data`;

async function request(method, url, body) {
  const token = await M.auth.currentUser.getIdToken();
  const res = await fetch(url, {
    cache: 'no-store',
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 404) return null; // todavía no hay copia
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error('Firestore respondió ' + res.status);
    err.conflict = [400, 409, 412].includes(res.status) && /FAILED_PRECONDITION|ABORTED|ALREADY_EXISTS|already exists/i.test(text);
    throw err;
  }
  return res.json();
}

const snapshot = () => ({ expenses: G.state.expenses, subs: G.state.subs, budget: G.state.budget, categories: G.state.categories, removed: G.state.removed || [] });
const isEmpty = () => !G.state.expenses.length && !G.state.subs.length && !G.state.updatedAt;

// ---------- Widget
// El widget no puede iniciar sesión, así que lee un documento público (widgetPublic/resumen) con solo lo que enseña:
// lo que queda del mes. Solo lo escribe la cuenta dueña (config.js); las reglas de Firestore lo comprueban.
const ROOT = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/`;
async function publishWidget() {
  try {
    if (uid() !== (window.GastosConfig || {}).inboxOwnerUid) return 'Esta cuenta no es la dueña del widget';
    const today = G.todayISO();
    const st = P.monthStats(G.state.expenses, today.slice(0, 7), G.state.budget, today);
    // Gastado por categoría este mes (las que tienen gasto, de más a menos), para el widget
    const cats = P.categoryTotals(G.state.expenses, today.slice(0, 7), G.CATEGORIES).filter(r => r.spent > 0)
      .sort((a, b) => b.spent - a.spent).slice(0, 8).map(r => [r.category, Math.round(r.spent * 100) / 100]);
    await request('PATCH', ROOT + 'widgetPublic/resumen', { fields: {
      cats: { stringValue: JSON.stringify(cats) },
      left: { doubleValue: Math.round(st.left * 100) / 100 }, spent: { doubleValue: Math.round(st.spent * 100) / 100 },
      budget: { doubleValue: G.state.budget }, month: { stringValue: today.slice(0, 7) }, at: { integerValue: String(Date.now()) }
    } });
    return '';
  } catch (e) { return String(e && e.message || e); }   // el widget solo se queda con el dato anterior
}
// Botón de Ajustes: publica ya y dice qué ha pasado
G.publishWidget = async () => {
  if (!M || !M.auth || !M.auth.currentUser) return 'Sin sesión';
  return publishWidget();
};

// Lee la nube, la junta con lo del móvil y escribe solo si nadie la ha tocado entre medias (shared/safepush.js)
async function push() {
  if (!G.state.updatedAt) { G.state.updatedAt = Date.now(); G.save({ touch: false }); }
  let remoteAt = 0, sentAt = 0;
  await window.SafePush.safePush({
    read: async () => {
      const doc = await request('GET', docUrl());
      const raw = S.fromFirestoreDoc(doc);
      remoteAt = raw ? raw.updatedAt : 0;
      return doc ? { doc: raw && P.parseCloudState(raw.json), updateTime: doc.updateTime } : null;
    },
    build: remote => {
      if (remote) {
        const before = snapshot();
        Object.assign(G.state, P.mergeStates(before, remote, remoteAt > G.state.updatedAt),
          { updatedAt: Math.max(G.state.updatedAt, remoteAt + 1) });
        G.save({ touch: false });
        // Repintar solo si ha llegado algo: repintar pierde lo que se esté eligiendo
        if (!window.SafePush.sameData(before, snapshot())) G.render();
      }
      sentAt = G.state.updatedAt;
      return { updatedAt: sentAt, json: JSON.stringify(snapshot()) };
    },
    write: async (state, updateTime) => {
      const cond = updateTime ? 'currentDocument.updateTime=' + encodeURIComponent(updateTime) : 'currentDocument.exists=false';
      try {
        await request('PATCH', `${docUrl()}?updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=json&${cond}`, S.toFirestoreFields(state));
        return true;
      } catch (err) {
        if (err.conflict) return false;
        throw err;
      }
    }
  });
  // Si el usuario cambió algo mientras se subía, queda pendiente para la siguiente subida
  if (G.state.updatedAt === sentAt) {
    pending = false;
    store.del(PENDING_KEY);
    markOk();
  }
  publishWidget();
}

function warn(err) {
  badge({ error: String(err && err.message || err), syncing: false });
  console.warn('Gastos: nube no disponible por ahora:', err);
  if (!warned) { warned = true; G.toast('No se pudo sincronizar. Tus datos siguen en el móvil.'); }
}

async function flush() {
  if (!pending || !connected) return;
  try { await push(); } catch (err) { warn(err); }
}

// Una lectura de la nube y decidir qué copia gana
async function connect() {
  try {
    const session = await Promise.race([M.ready.then(() => true), new Promise(r => setTimeout(() => r(false), 10000))]);
    if (!session) return false;
    // Los datos del móvil son de una cuenta; si ahora entra otra, no se suben a la nueva.
    const action = S.ownerAction(store.get(OWNER_KEY), uid());
    if (action === 'wipe') { pending = false; store.del(PENDING_KEY); G.reset(); }
    if (action !== 'keep') store.set(OWNER_KEY, uid());

    const raw = S.fromFirestoreDoc(await request('GET', docUrl()));
    const remote = raw && P.parseCloudState(raw.json) ? raw : null;
    const what = S.decideDoc({ localEmpty: isEmpty(), localUpdatedAt: G.state.updatedAt, remote });
    if (what !== 'none' && remote && !isEmpty()) {
      // Las dos copias tienen datos y son distintas (otro dispositivo): se juntan y se sube el resultado
      Object.assign(G.state, P.mergeStates(snapshot(), P.parseCloudState(remote.json), what === 'adopt'));
      G.save(); G.render();
    } else if (what === 'adopt') {
      const data = P.parseCloudState(remote.json);
      Object.assign(G.state, data, { updatedAt: remote.updatedAt });
      G.save({ touch: false }); G.render();
      G.toast('Datos recuperados de la nube');
    } else if (what === 'upload') pending = true;
    connected = true;
    await flush();
    if (!pending) { markOk(); publishWidget(); }
    return true;
  } catch (err) { warn(err); return false; }
}

// Botón "Sincronizar ahora": vuelve a leer la nube y sube lo pendiente
async function syncNow() {
  badge({ syncing: true });
  const ok = await connect();
  if (ok && !pending) G.toast('Sincronizado');
}

const syncBtn = document.getElementById('sync-now');
if (syncBtn) syncBtn.addEventListener('click', () => {
  syncBtn.disabled = true;
  syncNow().finally(() => { syncBtn.disabled = false; });
});

G.onSave = () => {
  pending = true;
  store.set(PENDING_KEY, '1');
  badge({ dirty: true });
  clearTimeout(timer);
  timer = setTimeout(flush, PUSH_DELAY);
};

window.addEventListener('online', flush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

// Al abrir: leer la nube y, cuando termine (bien o mal), dejar paso al buzón de pagos
connect().finally(() => G.cloudDone());
