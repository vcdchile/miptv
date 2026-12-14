# Mi TV – reproductor M3U con lista precargada

Muestra tus canales en cuadrícula (Favoritos · Todos los canales · Categorías), con buscador,
reproductor con reconexión automática y cambio de canal con el control remoto (CH+/CH- o flechas arriba/abajo).
Funciona en celular y en Android TV / TV box (control remoto con foco resaltado).
La URL de la lista **no aparece en la app ni en el código**: se inyecta al compilar.

## Cómo obtener el APK (sin instalar nada)

1. Crea un repositorio **privado** en GitHub (ej. `mitv-app`) y sube TODO el contenido de esta carpeta
   (incluidas `.github/` y `keystore/`).
2. En el repo: **Settings → Secrets and variables → Actions → New repository secret**
   - `PLAYLIST_URL` = el enlace de tu lista (puede ser el bit.ly).
   - `ADMIN_PIN` = un PIN numérico (permite cambiar la lista desde dentro de la app, ver abajo).
   - `PLAYLIST_TOKEN` = (opcional, solo si el archivo de la lista está en un repo privado) token de GitHub de solo lectura.
3. Pestaña **Actions → Build APK → Run workflow**. En unos 5 min aparece el APK en **Artifacts** (`MiTV-apk`).
4. Descárgalo e instálalo (permite "orígenes desconocidos"). Las versiones nuevas se instalan encima de la anterior.

## Actualización de la lista
- Cada vez que abres la app busca la lista de nuevo (y también si vuelves a ella después de ~10 min).
- Botón **actualizar** (flechas circulares, arriba a la derecha) o deslizar hacia abajo en el celular.
- Si no hay internet muestra la última lista guardada.

## Cambiar la lista más adelante
- Cambiar el **contenido**: edita el archivo `.m3u` en GitHub; la app lo toma sola.
- Cambiar **dónde está** la lista, sin recompilar: mantén presionado el botón actualizar → PIN → "Cambiar lista".
  El campo siempre aparece vacío: la URL actual nunca se muestra. "Restablecer lista original" vuelve a la de fábrica.
- O bien actualiza el secret `PLAYLIST_URL` y vuelve a correr el workflow.

## Uso
- Mantén presionado un canal (u OK largo en el control) para agregar/quitar de **Favoritos**.
- En el reproductor: arriba/abajo o CH+/CH- cambian de canal; OK muestra los controles.

## Compilar en tu PC (opcional)
JDK 17 + Android SDK + Gradle 8.7: `gradle assembleRelease -PPLAYLIST_URL="https://..." -PADMIN_PIN=1234`

## Personalizar
- Nombre de la app: `app/src/main/res/values/strings.xml` (`app_name`)
- Colores: `app/src/main/res/values/colors.xml` · Ícono: `app/src/main/res/drawable/ic_launcher.xml`

## Sobre "oculta"
La URL va ofuscada dentro del APK y la interfaz no la muestra. No es secreto absoluto: la app tiene que pedir la
lista por internet y alguien con herramientas para inspeccionar el tráfico podría verla.
Además, si el archivo de la lista está en un repo **público** de GitHub, cualquiera que encuentre ese repo la ve.
Para esconderla de verdad: pasa el repo de la lista a privado y usa `PLAYLIST_TOKEN`.
Mantén también privado este repo de la app (los artifacts de repos públicos los puede descargar cualquier usuario de GitHub).
