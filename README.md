# Mesa Lista

App Android para explicar juegos de mesa: haces una foto a la caja, reconoce el juego, busca su reglamento oficial en internet y te prepara la explicación (con guion para leer en voz alta, chuleta y dudas por voz).

## Descargar
**[⬇️ Descargar la última versión (MesaLista.apk)](../../releases/latest/download/MesaLista.apk)**

La primera vez, la app te pide una clave gratuita de Gemini: https://aistudio.google.com/apikey

## Cómo se compila
Cada cambio en `main` lanza GitHub Actions (`.github/workflows/apk.yml`), que genera el proyecto Android con Capacitor, compila, firma y publica la APK en *Releases*.

- `www/` — la app (HTML/JS).
- `www/native.js` — conexión con Android: Gemini, voz, dictado, almacenamiento, BGG.
- `www/seed-coleccion.js` — colección inicial importada de BGG.
- `scripts/patch_android.py` — permisos, icono y versión.
- `keystore/` — llave de firma (uso personal), para poder actualizar la app sin desinstalar.

Datos de juegos: BoardGameGeek.
