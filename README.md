# Miptv PWA

Versión web instalable (**PWA**) del reproductor **Miptv**, sin necesidad de `npm` ni compilación.

## Qué incluye
- Diseño oscuro `#070B14` / cian `#00E5FF` y logo oficial **Miptv**.
- Splash de carga rápido (`LOADING...` → `LOADED`).
- Categorías dinámicas (compactas en horizontal/PC), favoritos en `localStorage`, buscador desplegable, selector de 3 tamaños de íconos y revisión opcional de señal online/offline.
- Reproductor **1x / PiP / 2x / 4x** con `hls.js` (`.m3u8`) y `mpegts.js` (`.ts`/`.flv`).
- Recargador automático cuando un canal se congela o cae (hasta 5 reintentos) y botón manual de recargar señal.
- Barra superior siempre visible y clickeable por encima del listado lateral translúcido de canales (`Enter` abre todas las opciones y canales juntos).
- Interruptor remoto (`remote_config.json`) compatible con el de Android.

## Privacidad y uso con GitHub privado
**Nunca escribas tu `GITHUB_TOKEN` dentro del código ni en GitHub Actions para la PWA**: en un navegador cualquiera podría leerlo en las herramientas de desarrollo.

Por eso la PWA guarda tu enlace y token **únicamente en el `localStorage` de tu navegador**, al abrir el ícono de ajustes (`⚙`) la primera vez. También puedes subir un archivo `.m3u` directamente.

## Cómo publicarla e instalarla
1. **Con GitHub Pages**:
   - En un repo **privado**, GitHub Pages requiere **GitHub Pro / Team / Enterprise**.
   - Si usas GitHub gratuito, crea un **repo público aparte** solo con el contenido de la carpeta `pwa/` (no contiene secretos ni enlaces privados) o usa **Cloudflare Pages** conectado a tu repo privado.
2. En **Settings → Pages**, elige publicar desde la rama principal apuntando a `/pwa` (o raíz si subiste solo esa carpeta).
3. Abre la URL `https://...` en **Chrome** o **Edge** (Windows, Mac o Android) y pulsa **Instalar** (o el ícono de instalación en la barra de direcciones).

## Nota sobre CORS y enlaces HTTP
Los navegadores bloquean algunos canales que no permiten CORS o que usan `http://` desde una web `https://`. Si algún canal falla en el navegador, puedes configurar un **proxy CORS** (por ejemplo, un Cloudflare Worker propio) en la opción de ajustes de la PWA.

## Prueba local en Windows
Desde la carpeta `pwa/`:
```bash
python -m http.server 8080
```
Luego abre `http://localhost:8080` en Chrome o Edge.
