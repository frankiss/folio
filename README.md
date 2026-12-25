# Folio: editor Markdown estilo Ulysses para iPad, sobre Dropbox

PWA estática (sin servidor). Las hojas son archivos `.md`/`.txt` en tu Dropbox y los grupos son carpetas. Funciona sin conexión gracias a una caché en IndexedDB y sincroniza al volver la red.

**URL de la app:** https://frankiss.github.io/folio/ (se publica sola con cada push a `main` mediante GitHub Actions).

## 1. Publicar (una vez)
Hace falta HTTPS para el service worker y para OAuth. Cualquier hosting estático sirve; sube **el contenido de `dist/`**:

| Opción | Pasos |
|---|---|
| GitHub Pages | Crea un repo `folio`, sube `dist/*` a la raíz y activa Settings → Pages (branch `main`, `/root`). URL: `https://<usuario>.github.io/folio/` |
| Netlify Drop | Arrastra la carpeta `dist` a app.netlify.com/drop |
| Cloudflare Pages | Crea un proyecto con "Direct upload" de `dist` |

## 2. Crear la app de Dropbox (una vez)
1. https://www.dropbox.com/developers/apps → **Create app** → *Scoped access* → *Full Dropbox* (o *App folder* si solo quieres `/Apps/<nombre>`).
2. Pestaña **Permissions**: marca `files.metadata.read`, `files.metadata.write`, `files.content.read`, `files.content.write` y pulsa *Submit*.
3. Pestaña **Settings**:
   - *OAuth 2 → Redirect URIs*: añade la URL exacta de tu despliegue (la app la muestra en Ajustes), p. ej. `https://<usuario>.github.io/folio/`.
   - *Allow public clients (Implicit Grant & PKCE)*: **Allow**.
   - Copia la **App key**. No uses nunca el *App secret*, porque el flujo PKCE no lo necesita.

## 3. En el iPad
1. Abre la URL en Safari, pulsa Compartir → **Añadir a pantalla de inicio**.
2. Abre Folio, elige *Dropbox*, escribe la carpeta raíz (p. ej. `/Escritura`) y la App key.
3. **Conectar**:
   - Desde la pestaña de Safari, se redirige y vuelve sola.
   - Desde la app instalada, se abre una hoja de Dropbox. Inicia sesión, copia el código y pulsa **Pegar código**. Es la vía fiable en modo standalone de iOS, porque su almacenamiento está aislado del de Safari.

Si eliges el modo *Solo este dispositivo*, puedes probar la app sin Dropbox (con contenido de ejemplo).

## Atajos (Magic Keyboard)
| Atajo | Acción |
|---|---|
| ⌘1 / ⌘2 / ⌘3 | Biblioteca+hojas+editor / hojas+editor / solo editor |
| ⌘N / ⇧⌘N | Nueva hoja / nuevo grupo |
| ⌘O (o ⌘K) | Búsqueda rápida en todas las hojas (sin distinguir acentos) |
| ⌘F | Buscar y reemplazar en la hoja (regex) |
| ⇧⌘F / ⇧⌘T / ⇧⌘P | Modo foco / máquina de escribir / vista previa |
| ⇧⌘E / ⇧⌘I | Exportar grupo / estadísticas |
| ⌘S | Sincronizar ahora |
| ⌘\\ (o ⇧⌘D) | Pantalla dividida (en vertical: un lado arriba y otro abajo) |
| ⇧⌘L | Alternar tema claro/oscuro |
| ⇧⌘J | Entrada de diario de hoy (la crea o la abre y añade la hora) |
| ⇧⌘K | Comentario `%% … %%` (sobre la selección o vacío) |
| ⇧⌘O | Ir a un título de la hoja |

## Interfaz
- **Barra que se oculta**: al escribir, la barra del editor desaparece. Vuelve al mover el puntero, al tocar la franja superior o al tocar fuera del texto. Se puede desactivar en Ajustes.
- **Pantalla dividida**: muestra dos hojas a la vez. Al tocar un lado, ese lado queda activo, y la hoja que elijas en la lista se abre allí. El botón de cadena enlaza el desplazamiento de los dos lados (en proporción). Si abres la misma hoja en los dos lados, cada edición aparece en ambos. La pantalla dividida y las hojas abiertas se recuerdan al volver a abrir la app.

- **Ancho de los paneles**: arrastra el borde derecho de la biblioteca o de la lista (180–420 px y 220–520 px). Con doble toque vuelve al ancho por defecto, y con el borde seleccionado las flechas ← → lo cambian de 16 en 16 px. El ancho se recuerda.

## Escritura
- **Diario**: grupo fijo arriba en la biblioteca (carpeta `<raíz>/Diario`, configurable). Hay una entrada por día, `AAAA-MM-DD.md`, que empieza con el título `# AAAA-MM-DD HH:MM`. Si la abres otra vez ese mismo día, se añade un subtítulo `## HH:MM` al final. Las entradas se ordenan de la más reciente a la más antigua.
- **Comentarios**: el texto entre `%%` y `%%` aparece resaltado y no cuenta como palabras ni sale en la vista previa ni en las exportaciones. La sintaxis es compatible con Obsidian.
- **Objetivo diario**: se fija en Ajustes → Editor. Un anillo en la barra muestra las palabras de hoy, y en Estadísticas hay un gráfico de 14 días y la racha. Se cuenta el saldo neto de palabras escritas en este dispositivo; dividir, unir o restaurar versiones no cuenta.
- **Navegador de títulos**: el botón de lista o ⇧⌘O muestra los `#` de la hoja y salta al que elijas.
- **Tipografía automática** (se puede desactivar): las comillas `"` se convierten en « » (es), „ “ (de) o “ ” (en) según el idioma configurado, `--` en —, `...` en … y el apóstrofo tras una letra en ’. No se aplica en código, tablas ni en `---` al inicio de línea.
- **Unir y dividir hojas**: *Dividir hoja en el cursor* (menú ⋯ del editor) crea una hoja nueva con el resto del texto, justo después de la actual. *Unir con la siguiente* añade el texto de la hoja siguiente a esta y elimina la siguiente (recuperable en Dropbox).

## Datos y seguridad
- **Copia automática diaria**: al sincronizar, si han pasado más de 24 h desde la última copia, se guarda un `.zip` con todas las hojas y `.folio.json` en `<raíz>/_Backups/` y se conservan las 14 más recientes. En Ajustes → Datos puedes además *Descargar copia .zip* o *Copiar ahora en Dropbox*.
- **Cambios remotos casi al instante**: la app usa el aviso de cambios de Dropbox (`list_folder/longpoll`), así que lo que escribas en otro dispositivo llega en pocos segundos mientras Folio está abierta. Si el aviso falla, se vuelve a la consulta cada 90 s.
- **Conflictos**: tu versión queda como copia «(conflicto …)», marcada en rojo en la lista. Con *Comparar con el original…* (menú ⋯ de la hoja o tocando el aviso) ves las diferencias palabra a palabra y eliges *Usar mi copia*, *Usar la versión actual* o *Mantener ambas*.
- **Registro de sincronización**: Ajustes → Datos → *Registro*. Guarda las últimas 300 entradas y se puede copiar para diagnosticar fallos.

## Modelo de datos
- Las **hojas** son `*.md|*.markdown|*.txt` bajo la raíz. El título que se muestra es la primera línea, y el nombre del archivo es independiente (menú ⋯ → *Renombrar archivo* propone el título).
- Los **grupos** son carpetas. Se ignoran los archivos y carpetas que empiezan por `.`.
- `<raíz>/.folio.json` guarda el orden manual y los objetivos, y se sincroniza entre dispositivos (si dos dispositivos lo editan, gana el último que escribe).
- Las exportaciones con la opción Dropbox se guardan en `<raíz>/_Export/`. Las carpetas `_Export` y `_Backups` no se muestran en la biblioteca.

## Sincronización y conflictos
- Cada pulsación se guarda en IndexedDB a los 0,4 s y se sube a Dropbox a los 2,5 s de inactividad. También se sube al pasar la app a segundo plano.
- La subida usa `mode: update` con el `rev` conocido, es decir, control de concurrencia optimista. Si el archivo cambió en otro dispositivo, **tu versión se guarda como `Nombre (conflicto AAAA-MM-DD HHMMSS).md`** y la remota pasa a ser la oficial. Nunca se pierde texto.
- *Versiones…* lista las revisiones de Dropbox (`list_revisions`) y permite restaurarlas. La restauración se puede deshacer con ⌘Z.
- Para que el sistema no borre la caché, instala la app en la pantalla de inicio. Así iOS no aplica la purga de 7 días de Safari.

## Desarrollo
```sh
npm install
./build.sh        # → dist/
cd dist && python3 -m http.server 8000   # para probar con OAuth y SW en remoto se necesita HTTPS
```
Código en `src/`: `main.js` (UI y sincronización), `editor.js` (CodeMirror 6: foco, máquina de escribir, resaltado Markdown), `dropbox.js` (API v2 + PKCE), `localfs.js` (backend local), `store.js` (IndexedDB).
