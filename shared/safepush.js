// Subir un documento sin pisar lo que otro dispositivo haya escrito: leer, juntar y escribir solo si
// nadie lo ha cambiado desde la lectura (si no, se repite). Sin red ni DOM.
//   read()  -> { doc, updateTime } | null (no existe). doc = null significa que no se puede leer.
//   build(doc | null) -> lo que hay que subir
//   write(estado, updateTime | null) -> false si el documento cambió entre medias
(function (root) {
  async function safePush({ read, write, build, tries = 5 }) {
    for (let i = 0; i < tries; i++) {
      const remote = await read();
      if (remote && !remote.doc) throw new Error('La copia de la nube está dañada; no la sobrescribo.');
      const state = build(remote ? remote.doc : null);
      if (await write(state, remote ? remote.updateTime : null)) return state;
    }
    throw new Error('La nube está cambiando a la vez; se reintentará.');
  }
  const api = { safePush };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SafePush = api;
})(typeof window !== 'undefined' ? window : globalThis);
