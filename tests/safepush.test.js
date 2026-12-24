// Subir sin pisar lo que haya añadido otro dispositivo (shared/safepush.js)
const sx = id => ({ id, amount: 1, merchant: 'X', category: 'Otros', date: '2026-12-01' });
const sst = (o = {}) => ({ expenses: [], subs: [], budget: 1000, categories: ['Otros'], removed: [], ...o });

// Documento en memoria con versión: escribir solo vale si nadie lo ha cambiado desde la lectura
function fakeDoc(initial, { raceOnce } = {}) {
  const d = { state: sst(initial), version: 1, writes: 0, ids: () => d.state.expenses.map(e => e.id).sort() };
  d.read = async () => ({ doc: JSON.parse(JSON.stringify(d.state)), updateTime: d.version });
  d.write = async (state, updateTime) => {
    d.writes++;
    if (raceOnce) { d.state.expenses.push(raceOnce); d.version++; raceOnce = null; }
    if (updateTime !== d.version) return false;
    d.state = JSON.parse(JSON.stringify(state));
    d.version++;
    return true;
  };
  return d;
}
const io = (cloud, local) => ({
  read: cloud.read, write: cloud.write,
  build: remote => (remote ? Planner.mergeStates(sst(local), remote, false) : sst(local))
});
const rejects = async p => { try { await p; } catch (e) { return true; } return false; };

testAsync('subir conserva el gasto que añadió otro dispositivo', async () => {
  const cloud = fakeDoc({ expenses: [sx('pc')] });
  await SafePush.safePush(io(cloud, { expenses: [sx('movil')] }));
  assert.eq(cloud.ids(), ['movil', 'pc']);
});

testAsync('si la nube cambia entre leer y escribir, se vuelve a intentar', async () => {
  const cloud = fakeDoc({}, { raceOnce: sx('carrera') });
  await SafePush.safePush(io(cloud, { expenses: [sx('movil')] }));
  assert.eq(cloud.ids(), ['carrera', 'movil']);
});

testAsync('un gasto borrado no vuelve al subir', async () => {
  const cloud = fakeDoc({ expenses: [sx('a')] });
  await SafePush.safePush(io(cloud, { removed: ['a'] }));
  assert.eq(cloud.ids(), []);
});

testAsync('sin documento en la nube se crea', async () => {
  let got;
  await SafePush.safePush({ read: async () => null, build: () => 'nuevo', write: async (s, t) => { got = [s, t]; return true; } });
  assert.eq(got, ['nuevo', null]);
});

testAsync('se rinde tras 5 escrituras fallidas', async () => {
  let writes = 0;
  assert.ok(await rejects(SafePush.safePush({ read: async () => null, build: () => sst(), write: async () => { writes++; return false; } })));
  assert.eq(writes, 5);
});

testAsync('no escribe encima de un documento dañado', async () => {
  let writes = 0;
  assert.ok(await rejects(SafePush.safePush({ read: async () => ({ doc: null, updateTime: 1 }), build: () => sst(), write: async () => { writes++; return true; } })));
  assert.eq(writes, 0);
});

test('sameData: mismo contenido en otro orden no obliga a repintar', () => {
  const a = sst({ expenses: [sx('1'), sx('2')], removed: ['z'] });
  assert.ok(SafePush.sameData(a, sst({ expenses: [sx('2'), sx('1')], removed: ['z'] })));
  assert.ok(!SafePush.sameData(a, sst({ expenses: [sx('1')] })));
  assert.ok(!SafePush.sameData(a, sst({ expenses: [sx('1'), sx('2')], budget: 900 })));
});
