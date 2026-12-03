# Gastos

App instalable (PWA) de gastos y suscripciones. Antes vivía dentro de `mi-app`; ahora es un proyecto aparte.

- Cada gasto guarda **fecha y hora** (`date` `AAAA-MM-DD`, `time` `HH:MM`, hora del dispositivo). La hora se ve en el
  listado de movimientos y se puede corregir al editar el gasto. Los pagos de Apple Pay usan la hora a la que llegan;
  las suscripciones automáticas no tienen hora.
- Usa el mismo proyecto de Firebase que Mi App (`shared/firebase-config.js`): mismos usuarios y mismos datos.
- Widget de iPhone (Scriptable): ver `widget/README.md`.

## Estructura

`index.html`, `core.js`, `screens/` (interfaz) · `gastoscore.js` (lógica pura) · `cloud.js`, `inbox.js` (nube y buzón de
Apple Pay) · `shared/` (sesión, estilos, animaciones) · `sw.js` y `manifest.webmanifest` (PWA) · `tests/`.

## Tests

`npm i -D playwright && node tests/run.js` abre cada `*.test.html` con Chromium sin interfaz.

## Publicar

GitHub Pages desde la rama `main` (raíz). Sube `VERSION` en `sw.js` cuando cambies archivos para forzar la actualización.
