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
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 404) return null; // todavía no hay copia
  if (!res.ok) throw new Error('Firestore respondió ' + res.status);
  return res.json();
}

const snapshot = () => ({ expenses: G.state.expenses, subs: G.state.subs, budget: G.state.budget, categories: G.state.categories, removed: G.state.removed || [] });
const isEmpty = () => !G.state.expenses.length && !G.state.subs.length && !G.state.updatedAt;

// ---------- Widget de la app de Claude
// El widget no puede iniciar sesión, así que lee un documento público con solo lo que enseña (lo que queda del mes)
// en una dirección secreta: widgetPublic/{código}. El código es de la cuenta y se guarda en users/{uid}/gastos/widget.
const ROOT = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/`;
const WID_KEY = 'gastos.widgetId.';
const isWid = k => typeof k === 'string' && /^[0-9a-f]{32}$/.test(k);
async function widgetId() {
  const local = store.get(WID_KEY + uid());
  if (isWid(local)) { G.widgetId = local; }
  const url = ROOT + `users/${uid()}/gastos/widget`;
  const doc = await request('GET', url);
  let id = doc && doc.fields && doc.fields.id && doc.fields.id.stringValue;
  if (!isWid(id)) {
    id = isWid(local) ? local : Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, '0')).join('');
    await request('PATCH', url, { fields: { id: { stringValue: id } } });
  }
  store.set(WID_KEY + uid(), id);
  G.widgetId = id;
  if (G.render) G.render();
  return id;
}
async function publishWidget() {
  try {
    const id = G.widgetId || await widgetId();
    const today = G.todayISO();
    const st = P.monthStats(G.state.expenses, today.slice(0, 7), G.state.budget, today);
    await request('PATCH', ROOT + `widgetPublic/${id}`, { fields: {
      left: { doubleValue: Math.round(st.left * 100) / 100 }, spent: { doubleValue: Math.round(st.spent * 100) / 100 },
      budget: { doubleValue: G.state.budget }, month: { stringValue: today.slice(0, 7) }, at: { integerValue: String(Date.now()) }
    } });
  } catch (e) { /* el widget solo se queda con el dato anterior */ }
}

async function push() {
  if (!G.state.updatedAt) { G.state.updatedAt = Date.now(); G.save({ touch: false }); }
  await request('PATCH', `${docUrl()}?updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=json`,
    S.toFirestoreFields({ updatedAt: G.state.updatedAt, json: JSON.stringify(snapshot()) }));
  pending = false;
  store.del(PENDING_KEY);
  markOk();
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
