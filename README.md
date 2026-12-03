# Bot 7x - Discord Bot

Este bot de Discord está diseñado para la comunidad 7x, proporcionando un sistema de tickets para compras de Robux y soporte.

## Requisitos

- Node.js v16.9.0 o superior
- Un token de bot de Discord

## Instalación

1. Clona o descarga los archivos en una carpeta.
2. Ejecuta `npm install` para instalar las dependencias.
3. Crea un archivo `.env` en la raíz con tu TOKEN:

```
TOKEN=tu_token_aqui
```

4. Asegúrate de tener el archivo `oxxo.jpg` en la raíz para las imágenes de pago.

## Configuración

- OWNER_ID: ID del propietario (996310284803248158)
- ADMIN_IDS: quién puede hacer cosas de owner (el propietario + `ADMINS_EXTRA`) — ver «Quien puede hacer cosas de owner»
- Canal principal: 1442456304420524146
- Categoría de tickets: 1184353695643729940
- Canal de métodos de pago: 1494475415597744360
- Rol automático para nuevos miembros: 1500335259575910450

## Funcionalidades

- Sistema de tickets con botones y modales
- Precios de Robux
- Métodos de pago
- Comandos slash: `/pagos` y `/precios`
- Todos los embeds en color negro (#000000)

## Licencias de grupos (solo owner)

Cuatro comandos que gestionan la whitelist de grupos de Roblox a través de **outfit-api**. El bot **no** toca Postgres: todo pasa por `/admin/groups` (ver `utils/outfitApi.js`).

| Comando | Opciones | Visibilidad |
|---|---|---|
| `/addgroup` | `group_id` (req.), `discord_user` (req.), `roblox_user` (req.) | Pública |
| `/regeneratetoken` | `group_id` (req.), `discord_user` (req.), `roblox_user` (req.) | Pública + token en privado |
| `/deletegroup` | `group_id` (req.), `motivo` (opc.) | Pública |
| `/checkgroup` | `group_id` (req.) | Pública |
| `/groups` | — | **Efímera** (solo quien la ejecuta) |

Requiere dos variables de entorno (ya definidas en Railway):

```
OUTFIT_API_URL=https://<servicio-outfit-api>.up.railway.app
OUTFIT_ADMIN_API_KEY=<la ADMIN_API_KEY de outfit-api>
```

Sin ellas el bot arranca igual y avisa por consola; los cuatro comandos responden que el sistema no está configurado. `OUTFIT_ADMIN_API_KEY` solo se lee en `utils/outfitApi.js`, viaja únicamente en la cabecera `x-admin-key` y no aparece en ningún mensaje ni log.

`/addgroup` comprueba **primero** contra Roblox que el Group ID existe: si no existe, se detiene y no crea ninguna licencia.

### Token de licencia

Un alta **nueva** genera una credencial propia del grupo (`7xl_…`). El bot la entrega en un **mensaje efímero que solo ve quien ejecutó el comando** — nunca en el embed público, porque publicar la credencial de un cliente en un canal es entregársela a todo el que pase por ahí, y eso no se puede deshacer.

Se muestra **una sola vez**: la API solo guarda su SHA-256, así que no hay forma de volver a consultarla. El embed público únicamente dice si se emitió y si llegó a entregarse.

**Reactivar una licencia no cambia el token**, así que el juego del cliente sigue funcionando sin tocar nada. El cliente usa ese token en `POST /v1/license/verify` (ver el README de `outfit-api`).

**Si el token se pierde, `/regeneratetoken`.** Emite uno nuevo e **invalida el anterior en el acto**. Los tres argumentos son obligatorios y `discord_user` / `roblox_user` **no modifican la licencia**: son una confirmación de identidad que debe coincidir exactamente con lo enlazado, o no se regenera nada. Sin ellos, un dedo mal puesto en un id de nueve cifras dejaría a otro cliente fuera de su propio juego sin aviso.

**Un solo mensaje, con el token dentro** (grupo, Discord enlazado, Roblox enlazado, regenerado por, fecha, alta original y token). Está pensado para ejecutarse **dentro de un ticket privado**, donde ya están solo el comprador y el staff autorizado — que son las dos partes que necesitan el token. Ese mensaje **no es efímero**: el token queda en el historial del canal donde se ejecute, así que no lo uses fuera de un ticket.

`/addgroup` funciona distinto: ahí el token va en un mensaje **efímero** aparte, porque su embed sí se publica en canales abiertos.

## Check Group's

El panel tiene un boton por comunidad. Al pulsarlo se pide el usuario de Roblox
y el bot responde **al momento**. Es **100% automatico**: el veredicto lo da
Roblox y nadie mas. No hay botones bajo los resultados, nadie revisa nada a
mano, no hay cola de pendientes y el owner no decide elegibilidad.

El dato no se estima: sale de `createTime` de la membresia, que es la fecha en
la que Roblox creo esa membresia. Se consulta con **Roblox Open Cloud**, filtrada
por el usuario, en **una sola peticion**:

```
GET https://apis.roblox.com/cloud/v2/groups/{GROUP_ID}/memberships
    ?maxPageSize=1&filter=user == 'users/{USER_ID}'
```

Nunca se recorre la lista de miembros del grupo: el filtro lo aplica Roblox, asi
que una comunidad de 300.000 miembros cuesta exactamente lo mismo que una de 3.

| Paso | Que pasa |
|---|---|
| 1 | El usuario pulsa el boton de una comunidad |
| 2 | Se abre el modal y escribe su usuario de Roblox |
| 3 | El bot resuelve usuario -> UserId (`users.roblox.com`) |
| 4 | Consulta SU membresia en ese grupo (Open Cloud, filtrada por UserId) |
| 5 | Calcula los dias desde `createTime` hasta hoy |
| 6 | Pide el avatar del jugador y el icono de la comunidad |
| 7 | Publica el resultado en el canal de resultados y confirma en efimero |

### El panel

Un Container de Components V2, como el de tickets: barra de color a la izquierda
y, DENTRO del mismo bloque, el texto, una linea por comunidad con su icono y los
botones. Antes era un embed clasico con los botones colgando debajo.

Nada del panel esta escrito a mano: las lineas, los iconos y los botones salen de
recorrer `config.CHECK_GROUPS`. Los botones se reparten en filas de 3.

El **panel de comunidades** (`verif.js`, el del canal de verificacion) sale de esa
MISMA lista. Antes tenia las tres comunidades escritas a mano, y eso significaba
que anadir una la dejaba fuera de ese panel sin que nada avisara: la gente se unia
a las que veia alli y luego Check Group's le decia que no pertenecia a una cuarta
que nunca le habian ensenado.

### Por que los iconos son emojis

Porque **el icono va a la izquierda del nombre**, y en Components V2 la imagen de
una Section es su `accessory`, que Discord pinta SIEMPRE a la derecha. No es que
no usemos la opcion: la API no la tiene. La unica imagen que Discord pinta a la
izquierda de un texto es un emoji.

Asi que `utils/groupEmojis.js` sube el icono real de cada comunidad como **emoji
de la aplicacion** (del bot, no del servidor: no gasta los 50 huecos del servidor,
funciona en cualquier servidor donde este el bot y no necesita permisos de gestion
de emojis). El nombre es `cg_<clave>_<hash del icono>`, y ese hash es lo que hace
que el sistema se mantenga solo:

| Situacion | Que pasa |
|---|---|
| Primer arranque | Se sube uno por comunidad |
| Reinicio sin cambios | Se encuentra por nombre y **no se sube nada** |
| El dueno cambia el icono en Roblox | Cambia el hash -> se sube el nuevo y se borra el viejo **de esa comunidad** |
| Roblox no da el icono | Esa comunidad sale con el emoji generico |
| Discord rechaza la subida | Igual: emoji generico, y el panel se publica |

Sin el hash en el nombre no habria forma de enterarse de que la foto ya no es la
misma; sin la reutilizacion por nombre, cada reinicio dejaria cinco emojis nuevos
y en unas semanas la app llegaria a su tope de 2000.

El icono se pide en **150x150**, no en 420x420: un emoji no puede pasar de 256 KB
y el icono de 7x UGC en 420 pesa 218, demasiado cerca del techo. En 150 el mayor
baja a 37 KB, y Discord los pinta a ~48 px de todos modos. El 420x420 se sigue
usando donde si se ve grande: la TARJETA DE RESULTADO.

Todo esto es decoracion y **nunca lanza**: un panel sin fotos es peor que uno con
ellas, pero un panel que no se publica porque una foto fallo es mucho peor.

Dos reglas mas que evitan estropear lo que ya esta publicado:

- **Si falta algun icono, no se reedita un panel que si los tiene.** Es preferible
  dejar el bueno a sustituirlo por uno sin fotos; el "no hay icono" se cachea 30
  minutos, asi que el siguiente arranque lo arregla solo.
- **El panel se busca primero entre los mensajes FIJADOS**, no en los ultimos 100:
  en un canal con movimiento, buscar solo en los ultimos 100 acaba publicando un
  duplicado en cuanto el panel queda enterrado.

### La tarjeta

Compacta y horizontal: tres columnas y nada mas.

```
Check Group's — 7x Community's
(o) soykevinsitop                                        [icono grupo]

Se unio            Antiguedad          Estado
14 feb 2026        198 dias            ELEGIBLE

                                        Solicitado por Kevin
```

| Elemento | Como |
|---|---|
| Avatar del jugador | `setAuthor({ name, iconURL })` — pequeño y redondo, junto al nombre |
| Icono de la comunidad | `setThumbnail(...)` — arriba a la derecha |
| Se unio / Antiguedad / Estado | Tres fields con `inline: true` |
| "Le faltan N dias para ser elegible" | Solo si NO es elegible: una linea suelta debajo, sin encabezado |
| Quien lo pidio | Footer: `Solicitado por <nombre>`. Sin Discord ID, sin emojis (ahi Discord no los renderiza) |

Nunca `setImage()`: una imagen a ancho completo hacia el embed demasiado alto.

Fuera de la tarjeta, a proposito: display name, UserId, GroupId, Discord ID,
fuente de verificacion, estado de membresia como bloque aparte, minimo requerido
como bloque aparte y hora de solicitud.

Si no pertenece, se publica igual con `NO PERTENECE` y guiones en fecha y
antiguedad: nunca un numero inventado. En ese caso, y solo en ese, se anade un
cuarto campo con el **link de la comunidad** para que pueda unirse y volver a
comprobarlo — el link tambien va en su respuesta efimera, para que no tenga que
ir al canal a buscarlo. Vive junto al label y al ID en `config.CHECK_GROUPS`.

Las dos imagenes se piden a Roblox en vivo:

| Imagen | Origen |
|---|---|
| Avatar del jugador | `thumbnails.roblox.com/v1/users/avatar-headshot` |
| Icono de la comunidad | `thumbnails.roblox.com/v1/groups/icons` |

Los PNG del repo (`se7en.png`, `7 communitys.png`, `$7 studio.png`) **no son la
fuente principal**: solo se adjuntan si Roblox aun no tiene un icono renderizado
para ese grupo. Y si falla cualquiera de las dos imagenes, la solicitud se
publica igual — una imagen es decoracion, nunca un motivo para no dar un
veredicto.

### El minimo de dias

```js
// config.js
MIN_GROUP_DAYS: 14,
```

Son los dias que Roblox exige de membresia antes de permitir un payout de grupo
hacia esa cuenta. **Esta escrito en un unico sitio**: el flujo, el texto del
panel y la linea de "te faltan N dias" lo leen todos de ahi. Para cambiarlo, se
cambia ese numero y nada mas.

No confundirlo con `ROBLOX_GROUP_DAYS_REQ`, que es el requisito propio del bot
en el canal de verificacion y sigue siendo independiente.

### Los IDs de las comunidades

```js
// config.js
CHECK_GROUPS: {
    noctra:      { label: '7x (Antes Noctra Study)', groupId: 282134403,  link: '...' },
    community:   { label: "7x Community's",          groupId: 59218460,   link: '...' },
    group7x:     { label: '#7x $tudio',              groupId: 1101699267, link: '...' },
    noctranuevo: { label: 'Noctra nuevo',            groupId: 679239229,  link: '...' },
    ugc:         { label: '7x UGC',                  groupId: 729107867,  link: '...' },
},
```

La clave de cada entrada es el sufijo del customId del boton (`cg_noctra` ->
`noctra`). De aqui salen TODAS las piezas: los botones que acepta
`handlers/buttons.js`, la fila y el icono de cada comunidad en el panel, y el
groupId contra el que consulta el flujo. Anadir una comunidad es escribirla aqui
y nada mas; no puede quedarse a medias.

El canal de resultados es `config.CHANNELS.CHECKGROUP_RESULTS`
(`1534758835531808869`), escrito una sola vez ahi. Si no esta en la cache del
cliente (arranque en frio) se pide a la API antes de darlo por perdido.

### Variable de entorno (Railway)

```
ROBLOX_OPEN_CLOUD_KEY=<API key de Roblox Open Cloud>
```

Es **obligatoria**: sin ella Check Group's no puede funcionar, porque Open Cloud
es la unica fuente de `createTime`. El bot arranca igual y lo avisa por consola,
pero cada solicitud respondera con un error al usuario.

La key necesita el permiso **`group:read`** (Groups -> Read) sobre **cada una**
de las comunidades configuradas arriba — las cinco — y su lista de IPs permitidas
tiene que dejar salir a Railway. Una comunidad nueva en `CHECK_GROUPS` sin ese
permiso en la key sale en el panel y responde `open_cloud_unauthorized`: el
usuario ve "no se pudo comprobar" y el motivo real queda en consola.

Igual que `OUTFIT_ADMIN_API_KEY`, **solo se lee en un sitio**
(`src/roblox/client.js`), viaja unicamente en la cabecera `x-api-key` y no
aparece en ningun mensaje ni en ningun log: todo fallo de Open Cloud se convierte
ahi mismo en un error con codigo, y el error original de axios — que lleva dentro
`config.headers` con la key — se descarta sin salir del modulo.

### Si algo falla

Un fallo **nunca** se traduce en "no elegible", y **no publica nada**. El usuario
recibe un unico mensaje efimero:

```
No se pudo comprobar tu antiguedad en Roblox en este momento.
Intenta nuevamente mas tarde.
```

El detalle tecnico (que grupo, que usuario, que codigo de error) se queda en la
consola de Railway. Los unicos errores que se le explican al usuario son los que
puede arreglar el mismo: username inexistente o mal escrito.

### Anti-spam

Dos limites por usuario de Discord, comprobados ANTES de tocar Roblox y antes de
publicar nada: una solicitud frenada no cuesta ni una peticion ni un mensaje en
el canal.

```js
// config.js
CHECKGROUP_ANTISPAM: {
    COOLDOWN_MS:    15_000,      // entre una comprobacion y la siguiente
    MAX_PER_WINDOW: 6,           // comprobaciones...
    WINDOW_MS:      10 * 60_000, // ...por cada 10 minutos (ventana deslizante)
},
```

Hacen falta los dos, porque responden a preguntas distintas: el cooldown corta
la rafaga (dobles clics, alguien probando diez usernames seguidos) y la cuota
corta el goteo sostenido — sin ella, 15 s de cooldown todavia permiten 240
comprobaciones por hora. La ventana es DESLIZANTE y no por cubos fijos: con
cubos, quien gasta su cuota al final de uno puede gastar otra entera al empezar
el siguiente y colar el doble de golpe justo en la frontera.

6 cada 10 minutos da de sobra para el uso real: comprobar las comunidades que a
uno le interesen y repetirlo. Con cinco configuradas, quien quiera comprobarlas
todas de una tacada lo hara en dos tandas.

Al usuario frenado se le dice **cuando** podra volver, con un timestamp de
Discord relativo, no con un "espera un momento" que no dice nada. Y una errata
en el username **no gasta cuota**: el formato se valida antes, y una errata no
cuesta ninguna peticion a Roblox.

Esto es el techo POR PERSONA. El techo global ya estaba en otra capa:
`src/roblox/rateLimiter.js` pacea cada ruta de Roblox con su propio token bucket
y abre el circuito si Roblox se queja. Y la cache de mas abajo hace que repetir
la misma consulta no llegue siquiera a salir.

La mecanica vive en `utils/spam.js`, que ya tenia los cooldowns por clave que
usa el resto del bot; lo nuevo es la cuota por ventana deslizante, que es
reutilizable desde cualquier otro flujo.

### Cache

Todo en memoria (`src/cache/memoryCache.js`), y cada TTL elegido por lo que de
verdad cambia:

| Dato | TTL | Por que |
|---|---|---|
| Identidad (username -> UserId) | 10 min | Un username no cambia de dueno entre dos clics |
| Membresia encontrada (`createTime`) | 5 min | `createTime` es inmutable mientras la membresia exista; los dias se recalculan igual en cada consulta |
| "No es miembro" | 60 s | Corto a proposito: es justo el caso de alguien que se va a unir y vuelve enseguida |
| Avatar del jugador | 60 min | Cambia si se cambia de ropa. Comprobar varios grupos seguidos cuesta UNA peticion |
| Icono de la comunidad | 12 h | Practicamente nunca cambia. El panel los pide todos al arrancar; con la cache, un reinicio no vuelve a pedirlos |
| Imagen que Roblox no dio | 5 min (avatar) / 30 min (icono) | Tambien se cachea el "no hay", pero poco: suele ser un render pendiente que se resuelve solo |

## Headless Horseman

Venta de un paquete cerrado: **31,000 Robux por $3,579 MXN** para comprar el Headless Horseman. Panel propio, ticket propio e interruptor de venta.

### Las cifras

Todas viven en `config.HEADLESS` y en ningun sitio mas — precio, Robux, precio de referencia en Roblox, dias de antiguedad y las dos comunidades. Cambiar el precio es cambiar **una linea**: el panel, el resumen del ticket y el aviso de pago lo leen de ahi.

El porcentaje de ahorro **no se escribe**: se calcula desde `PRECIO_MXN` y `PRECIO_ROBLOX_MXN` cada vez que se pinta el panel, para que no pueda quedarse anunciando el descuento de ayer.

### El panel

Se publica y se fija solo en `CHANNELS.HEADLESS` al arrancar el bot (`headless.js`). Es un Container de Components V2, igual que el panel de tickets: barra naranja, la imagen del Headless como miniatura a la derecha y **los dos botones dentro del bloque**.

- **Comprar** — abre el formulario y crea el ticket.
- **Verificar** — enlace al canal de Check Group's, para comprobar la antiguedad antes de pagar.

La imagen se busca como `headless.png` y, si no esta, `transparent (1).png`. Se sube como adjunto con el hash del contenido en el nombre, asi que reemplazar el archivo hace que el panel se reedite solo en el siguiente arranque.

### El ticket

Un ticket de compra de Robux normal: mismos mensajes, mismos metodos de pago, mismo boton de "PAGO REALIZADO" del owner. Dos diferencias:

1. Solo se pregunta el **usuario de Roblox**. La cantidad y el precio son fijos.
2. El canal se llama `headless-0001`.

Internamente el tipo de ticket es `comprar`, no `headless`, y es a proposito: de ese tipo cuelgan el boton de pago del owner, el "PAGO EXITOSO" del cliente, el registro en el canal de pedidos y el ranking de compradores. Un tipo nuevo dejaria el ticket a medio funcionar. Por lo mismo, el resumen usa las mismas etiquetas que el de compra normal ("Usuario de Roblox", "Robux a recibir", "Precio a pagar"): es de ahi de donde `utils/orderNotify.js` saca los datos del ranking.

### /headless on|off (solo owner)

Abre o cierra la venta.

| Comando | Boton Comprar | Panel |
|---|---|---|
| `/headless on` | abre el ticket | "Venta abierta" |
| `/headless off` | responde que todavia no esta a la venta | "Venta cerrada" |

El boton sigue pulsable con la venta cerrada **a proposito**: quien llega lee por que no puede comprar todavia, en vez de encontrarse un boton gris sin explicacion.

El estado se guarda en `DATA_DIR/headlessSale.json`, no en memoria: un reinicio del bot no puede abrir una venta que estaba cerrada. Por defecto **cerrada** — un fichero que no existe, corrupto o a medias significa cerrada, nunca abierta. Sin un Volume montado en `DATA_DIR`, un redeploy vuelve a dejarla cerrada.

Cada cambio repinta el panel al momento; si el repintado falla, el estado ya esta guardado y la respuesta lo dice.

## Mejoras del servidor (boosts)

Cuando alguien mejora el servidor, el bot publica una tarjeta en
`CHANNELS.BOOST`: embed gris, el avatar y el nombre de quien ha boosteado en la
linea de autor (`@Sombra`) y la animacion cerrando el mensaje abajo.

La arroba de esa linea se escribe a mano: la linea de autor de un embed es texto
plano y no admite menciones. La mencion de verdad, la que Discord pinta en azul,
esta en la descripcion. El nombre es el que se ve en el chat: el apodo del
servidor por delante del de la cuenta.

El avatar va de AUTOR y no de thumbnail a proposito: de thumbnail Discord lo
pinta grande arriba a la derecha y le roba el ancho a la descripcion, asi que el
texto queda estrecho y se lee pequeno al lado de la foto. Como icono del autor
sale pequeno y redondo, encima del texto, y la descripcion se queda con todo el
ancho de la tarjeta.

### Como se detecta: DOS detectores

Hacen falta los dos. Cada uno cubre el agujero del otro, y un candado
compartido (60 s por usuario) impide que un boost visto por ambos se anuncie dos
veces.

**1. `GuildMemberUpdate`** — `premiumSince` pasa de `null` a una fecha. Ese salto,
y solo ese, es un boost que empieza.

Ese evento llega para **cualquier** cambio de un miembro: un rol, un apodo, un
timeout. Por eso la decision no esta en el listener sino en `esBoostNuevo()`, y
por eso hay tres casos que NO se anuncian por esta via:

| Situacion | Por que no |
|---|---|
| Ya boosteaba y cambia otra cosa | No es un boost nuevo; anunciarlo diria que acaba de boostear cada vez que cambia de rol |
| Deja de boostear | Es el salto contrario |
| El miembro no estaba en cache (`partial`) | Discord no dice como estaba ANTES, asi que no se puede afirmar que no boosteaba |

**Su agujero, y es grave:** discord.js SOLO emite este evento si el miembro esta
en la cache. Con `Partials.GuildMember` desactivado —lo esta, y activarlo
afectaria a todo el bot— su handler hace `guild.members.cache.get(id)` y, si no
lo encuentra, emite `GuildMemberAvailable` **en lugar de** `GuildMemberUpdate`.
Discord manda al arrancar solo los miembros CONECTADOS de un servidor grande,
asi que un booster que llevara callado desde el ultimo reinicio no se anunciaria
nunca.

**2. El mensaje de sistema de boost** (tipos 8, 9, 10 y 11), el que Discord
publica en el canal de sistema del servidor. Llega **siempre**, este el miembro
en cache o no, y su autor es quien ha boosteado. Ese es justo el hueco que tapa.

**Su agujero:** depende de que "Enviar un mensaje cuando alguien mejore este
servidor" siga activado en Ajustes del servidor -> Informacion general, y de que
el bot vea ese canal.

Por separado cada uno se deja boosts sin anunciar; juntos, solo si fallan los dos
a la vez.

### El contador de mejoras

Se pide el servidor **a la API**, no se lee de la cache. El evento del miembro y
el que actualiza el numero de mejoras del servidor son dos eventos distintos y no
hay orden garantizado, asi que la cache puede tener el numero de ANTES del boost
— el unico que no se puede anunciar. Si la peticion falla se usa la cache, que es
mejor que no anunciar nada.

El plural se calcula (`1 mejora` / `3 mejoras`): un "ahora tenemos 1 mejoras" en
el primer boost del servidor es justo el detalle que delata un anuncio hecho a
medias.

### La animacion

El fichero del repo se llama `image-1788931423031.png` pero **es un GIF**
(800x320, 234 frames, 6,5 MB). Se adjunta con nombre `boost.gif` a proposito:
Discord decide por la extension del ADJUNTO si lo anima, asi que con `.png` se
publicaria congelado. Para sustituirlo basta con dejar un `boost.gif` en la raiz
— se busca antes que el otro.

Hay un anti-duplicado de 60 s por usuario: un reintento de la pasarela o dos
shards no pueden anunciar el mismo boost dos veces. Y nada de este flujo lanza:
por el listener pasan todos los cambios de todos los miembros, asi que un fallo
publicando el anuncio no puede tumbarlo.

## Estado de entrega de Robux

Un panel en `CHANNELS.GROUP_STATUS` que dice, de un vistazo, desde que
comunidades se estan enviando Robux ahora mismo. Existe para que un cliente no
tenga que preguntarlo.

Las comunidades salen de `config.CHECK_GROUPS`, la misma lista de la que viven
Check Group's y el panel de comunidades: anadir una la hace aparecer aqui sola,
activa, y tambien en el desplegable del comando.

### /groupactive (solo owner)

```
/groupactive grupo:<comunidad> estado:<on|off>
```

`on` la marca como que esta enviando Robux; `off`, como caida. El panel se
repinta al momento, y si el repintado falla la respuesta lo dice en vez de dejar
creer que ya esta.

El estado vive en `DATA_DIR/groupActive.json`, no en memoria: si el owner
enciende una comunidad y el bot se reinicia solo de madrugada, tiene que seguir
encendida. Lo contrario —volver sola al valor por defecto— cambiaria lo que se le
esta diciendo al cliente sin que nadie lo haya decidido.

**Por defecto, APAGADA.** Solo un `true` explicito enciende una comunidad, asi
que el panel se publica con las cinco en "no esta enviando" y el owner enciende
las que de verdad estan enviando. Un fichero perdido, corrupto o a medias, o una
comunidad recien anadida a config, caen en ese mismo lado: el panel se queda
callado en vez de prometer un envio que nadie ha confirmado.

El mensaje **ya esta publicado** antes de tocar el comando: `ensureGroupStatusPanel`
lo envia y lo fija al arrancar el bot (y tambien si el comando se ejecuta y el
panel no existiera todavia). `/groupactive` no publica uno nuevo cada vez: edita
ese mismo mensaje.

### El boton

Dentro del bloque va un boton de enlace **Verificar elegibilidad** que abre el
canal de Check Groups. Es el mismo patron que el del panel de comunidades: al
ser Link no lleva customId, asi que no pasa por `handlers/buttons.js` y no hay
nada que enrutar ni que pueda fallar.

Ese boton es la razon de que el panel sea un **Container de Components V2** y no
un embed clasico: un embed no admite botones — en un mensaje clasico quedarian
colgando debajo, fuera del marco de color.

### Tres detalles del panel

- **El titulo va en la DESCRIPCION**, como encabezado markdown, no en
  `setTitle()`. No es una preferencia: Discord no renderiza los emojis del
  servidor en el titulo de un embed —ni en el nombre de un field, ni en el
  footer—, ahi `<a:active:1529…>` se imprime crudo. En la descripcion si se
  pintan.
- **Cada comunidad lleva su icono de Roblox** (el mismo emoji de aplicacion que
  usan Check Groups y el panel de comunidades): con cinco grupos, el icono es lo
  que deja distinguirlos de un vistazo sin leer.
- **Con todas apagadas el panel se pone rojo** y lo dice con una linea. Un
  "se estan enviando desde estos grupos" en verde seguido de cinco cruces seria
  lo contrario de informar.
- **La hora del pie sale del fichero de estado, no del reloj.** El panel se
  repinta en cada arranque: una hora calculada al vuelo cambiaria el texto cada
  vez —reeditando el mensaje en cada reinicio— y ademas mentiria sobre cuando
  cambio el estado de verdad.

### El resumen de comunidades del ticket

Al abrir un ticket de Robux, el resumen incluye el estado del comprador en cada
comunidad (`utils/communityStatus.js`), para que no tenga que preguntarlo:

- **Una tarjeta por comunidad**, en linea, asi que Discord las coloca en filas de
  tres: icono de la comunidad, nombre y, debajo, los dias que lleva dentro con
  su marca de elegible o no.
- **Un campo de envio** al final, que lista SOLO las comunidades que el owner
  tiene encendidas con `/groupactive`, cada una con los dias del comprador y si
  puede recibir por ella. Si no puede por ninguna de las activas, se le avisa —
  es lo que evita que pague y se quede esperando.
- **La linea de autor lleva el avatar de la cuenta de ROBLOX**, no el de Discord:
  identifica a quien van los Robux. Es el unico sitio donde Discord pinta una
  imagen pequena junto a un texto.

El icono y el nombre de la comunidad van los dos en el VALUE del field, y el
nombre del field va vacio (un espacio de ancho cero), porque Discord no renderiza
los emojis del servidor en el nombre de un field.

Lo usan **los dos tickets de Robux**: la compra normal y el del Headless. La
diferencia es el umbral de dias con el que se juzga la elegibilidad, que es un
parametro: la compra normal se mide contra los dias que exige Roblox para pagar
(`MIN_GROUP_DAYS`, 14) y el Headless contra los suyos (`HEADLESS.DIAS_REQ`, 15).
Sin eso, una cuenta con 14 dias saldria elegible en un ticket de Headless que
pide 15 — prometiendole una entrega que todavia no puede recibir. Por eso la
elegibilidad se recalcula desde los dias en vez de usar el `eligible` que trae
`checkMembership`, que siempre viene medido contra MIN_GROUP_DAYS.

Las cinco consultas salen **a la vez** (`Promise.allSettled`) y comparten la
cache de `resolveRobloxUser`, asi que el username se resuelve una sola vez; lo
unico que se paga son las membresias, cacheadas 5 minutos.

**Nada de esto puede impedir que se abra un ticket.** Se calcula DESPUES de crear
el canal, y cualquier fallo se degrada a "no se pudo comprobar" en esa comunidad.
Un fallo nunca se convierte en un "no elegible": decirle a un cliente que no
puede recibir porque Roblox tardo en contestar le niega algo que si tenia, y en
pantalla se veria igual que un no legitimo. Con Roblox entero caido, el resumen
sale con las cinco en "no se pudo comprobar" y el ticket funciona igual.

## Anuncio del servidor

Un panel gris en `CHANNELS.ANUNCIO` (`anuncio.js`) que dice que vendemos Robux
baratos y por cuanto: titulo `7x COMMUNITY` como **enlace oculto** a la
invitacion, las ventajas del servidor, el GIF `7xwidebanner.gif` al final del
bloque y, debajo del GIF, un boton **Copiar**.

Se publica y se fija solo al arrancar. **Un reinicio no lo reenvia**: se busca
primero entre los mensajes fijados —no solo en los ultimos 100, que es lo que
acaba duplicandolo en un canal con movimiento— y solo se reedita si lo que dice
ha cambiado.

### El precio sale de `data/prices`

La linea del precio no esta escrita en `anuncio.js`: la lee de la misma tabla
con la que cobra el ticket. Es un anuncio publico, y un precio viejo ahi es peor
que no anunciarlo — subir precios ya es tocar un fichero, no dos. Si la tabla no
devolviera precio, esa linea desaparece sola en vez de publicar un numero
inventado.

Tampoco se anuncia un precio en dolares: en este repo no hay tipo de cambio en
ninguna parte, asi que seria un numero a mano que envejece igual.

### El boton Copiar

Responde con **un solo mensaje efimero**: el anuncio y nada mas, para que el
"Copiar texto" de Discord entregue justo eso. Efimero porque es para quien va a
reenviarlo, no para volver a llenar el canal.

Es el mismo anuncio, con **los mismos emojis de 7x**: Discord los pinta por id
para cualquiera que LEA el mensaje, tenga Nitro o no. Lo que pide Nitro es
**escribirlos** fuera del servidor de origen, y eso ya es cosa de quien lo pegue
— sin Nitro le saldran como `<:sale:1501…>` en crudo.

Las dos versiones salen de la misma lista `VENTAJAS`, asi que no pueden acabar
diciendo cosas distintas. Cambian dos cosas, y las dos porque ahi publica una
**persona** y no el bot:

| | Panel | Lo que da el boton |
|---|---|---|
| Invitacion | Enlace oculto en el titulo | URL a la vista |
| GIF | Adjunto, dentro del bloque | Su URL al final del texto |

- Los enlaces enmascarados (`[texto](url)`) son cosa de bots y webhooks: en un
  mensaje de usuario se imprimen con los corchetes a la vista, y no hay Nitro
  que lo arregle. Con la URL desnuda, ademas, Discord despliega debajo la
  tarjeta de invitacion del servidor, que para anunciarse es mejor que
  esconderla. Devolverle el enlace oculto rompe el anuncio **en silencio**: aqui
  se veria bien y mal en el servidor ajeno, y por eso hay un test.
- **El GIF viaja como enlace, no adjunto.** Pegada la URL, Discord la reconoce y
  lo pinta solo. Pero no puede estar escrita en el codigo: las de la CDN de
  Discord van firmadas y caducan en horas. Sale del **propio mensaje del panel**
  — `interaction.message` llega con los adjuntos firmados de nuevo en cada clic,
  asi que la URL siempre esta viva. Adjuntar el fichero tampoco valdria: son
  9,1 MB por clic, y lo que hace falta al pegarlo en otro servidor es una URL
  que Discord reconozca, no un adjunto.

### La invitacion

`config.INVITE_URL` es `discord.gg/7xcommunity`. Verificado contra la API de
Discord: `7xcommuntiy` —con las dos ultimas letras cambiadas— devuelve 404
"Unknown Invite".

## Alianzas con otros servidores

Un quinto boton en el panel de tickets, justo despues de **Comprar**, que abre
un ticket `alianza-0001` para que otro servidor solicite aliarse con 7x.

El ticket es un bloque gris con los requisitos, lo que no se acepta, los pasos
y **cinco botones dentro**: los tres que rellenan la solicitud, **Completado** y
**Cerrar Ticket**.

### El tipo de ticket es `alianza`, no `comprar`

A diferencia del Headless —que se guarda como `comprar` para heredar el flujo de
pago— este va al reves: no tiene que heredar nada. De `comprar` cuelgan el boton
de "PAGO REALIZADO" del owner, el registro en el canal de pedidos y el ranking de
compradores. Con el tipo propio, una solicitud de alianza no se cuela en ninguno
de los tres, y hay un test que lo fija.

El boton de cerrar reutiliza el customId `cerrar_ticket` de siempre, asi que lo
atiende el cierre con confirmacion que ya existia en vez de un cierre paralelo.

### Lo que se pide

| | |
|---|---|
| Tematica | Gaming. Tambien socializacion, ambiente, roleplay y venta de productos que **no** sean Robux |
| Tamano | Mas de `config.ALIANZA.MIN_MIEMBROS` miembros (1.000) |
| Fuera | Servidores que **vendan Robux**, pornografia, contenido subido de tono y actividades ilicitas |

El minimo sale de `config.ALIANZA.MIN_MIEMBROS` y de ningun otro sitio: se dice
en **tres** (el panel del ticket, la respuesta al pegar el enlace y la tarjeta que
revisa el staff), y escrito a mano en alguno acabaria pidiendo una cosa distinta
de la que comprueba el bot.

### Los pasos

1. Publicar nuestro anuncio de `CHANNELS.ANUNCIO` en su servidor.
2. Subir **aqui** una captura donde se vea en que canal lo publicaron.
3. Rellenar los tres botones: el mensaje que publicariamos de ellos en
   `CHANNELS.ALIANZA`, el enlace de su servidor y de que trata.
4. Pulsar **Completado**.

Cada campo rellenado cambia su marca del panel de pendiente a hecho y su boton
de azul a gris, asi que se ve de un vistazo lo que queda.

**El enlace y la descripcion se rellenan una sola vez.** Puesto uno, su boton
queda deshabilitado. Lo marca `unaVez` en la tabla `PRESENTACION`, y la regla
vive en **una** funcion (`bloqueado`) que usan las tres puertas por las que se
podria colar un cambio: el boton (para apagarse), el clic (para no abrir el
formulario) y el envio del formulario (para no pisar lo guardado). Hace falta la
tercera: un modal abierto ANTES de que se guardara el valor puede llegar
despues, y sin comprobarlo ahi pisaria el bueno.

El **mensaje de alianza** no se bloquea, y es a proposito: es el que se acaba
publicando, asi que se puede seguir puliendo hasta que el owner lo acepte.

El panel avisa de cuales son de una sola vez **antes** de rellenarlos, y los
nombra desde la propia regla — avisar de unos y bloquear otros seria peor que no
avisar. Si aun asi se equivocan, el aviso al reintentar les ensena lo que tienen
puesto y les dice que lo escriban en el ticket para que lo corrija el staff. Lo rellenado vive en
`DATA_DIR/alianzas.json` con el id del canal como clave —no en memoria— porque
el bot se reinicia en cada despliegue y estos tickets duran dias: perder lo
escrito obligaria a rellenarlo todo otra vez sin que nadie avise de por que. Se
borra solo cuando el canal se borra.

### La comprobacion del enlace

Al pegar la invitacion, el bot se la pregunta a Discord
(`utils/discordInvite.js`, `/invites/<codigo>?with_counts=true`) y responde con
el **nombre del servidor y cuantos miembros tiene**. Es lo unico de los
requisitos que se puede comprobar de verdad, y evita fiarse de una captura.

**No rechaza nada por su cuenta.** Un servidor por debajo del minimo lo ve
dicho, pero puede enviar la solicitud igual; una invitacion que Discord no
contesta, un limite de peticiones o un fallo de red quedan en **"no se pudo
comprobar"**, nunca en un "no cumple". Decirle a alguien que su servidor es
pequeno porque Discord tardo en contestar le niega algo que si tenia, y en
pantalla se veria igual que un rechazo legitimo. Quien acepta una alianza es una
persona.

Lo unico que si es un dato firme es el **404**: esa invitacion esta caducada o
mal escrita, y se le dice para que la corrija.

### Completado

Exige los tres campos **y** la captura. Si falta algo, dice exactamente que — no
un error generico. La captura es la imagen mas reciente que haya subido quien
abrio el ticket, buscada en los ultimos 50 mensajes cuando hace falta: asi no hay
un escuchador mas por el que pase cada mensaje del servidor, y no puede quedarse
desincronizada si alguien borra su captura.

Con todo en su sitio, publica en el ticket una tarjeta de revision que menciona a
`config.ADMIN_IDS` y reune el enlace, el nombre y los miembros reales del
servidor, de que trata, el mensaje que publicariamos y la captura.

**La captura se resube, no se enlaza.** Las URLs de adjuntos de Discord van
firmadas y caducan en horas: una tarjeta que la enlazara se quedaria sin imagen
justo cuando el staff volviera a mirarla. Si la resubida falla, la tarjeta sale
igual con el enlace en el texto — lo que no puede pasar es que no salga nada.

Pulsarlo dos veces no manda dos solicitudes: queda `enviadoEn` en el fichero y el
segundo clic responde que ya esta en revision.

### Aceptar la alianza (solo owner)

La tarjeta de revision es un mensaje **normal del canal del ticket** —la ve el
solicitante y la ve el staff— y lleva dentro un boton **Aceptar alianza**. Que
sea publica y quien puede pulsarla son dos cosas distintas: lo segundo lo decide
`utils/permisos.js`, no donde esta el boton.

El flujo tiene dos pasos a proposito, igual que el cierre de ticket:

1. **Aceptar alianza** → una confirmacion efimera que enseña el mensaje exacto
   que se va a publicar, con **Si, publicar** y **Cancelar**. Publicar en un
   canal a la vista de todo el servidor no puede depender de un clic suelto, y
   ademas el texto es de otra persona.
2. **Si, publicar** → el bot publica en `CHANNELS.ALIANZA` el mensaje que
   escribio el solicitante junto al enlace de su servidor.

#### El anuncio publicado NO es un contenedor V2

Es la unica pieza del flujo que no lo es, y por una razon concreta: **la tarjeta
de "Ir al servidor"** —la que trae el icono, los miembros en linea y el boton de
unirse— la dibuja el cliente de Discord al ver un enlace `discord.gg` en el
**content** del mensaje. No es un embed que devuelva la API; comprobado,
`GET /channels/…/messages/…` devuelve cero embeds para un mensaje con solo el
enlace. Y un mensaje con el flag de Components V2 **no puede llevar content**.

Publicado como contenedor, el enlace se quedaba en texto azul y nadie podia
unirse de un clic. Asi que el anuncio va como mensaje clasico:

- **content** = el enlace, y solo el enlace → Discord pinta la tarjeta de unirse.
- **embed** = el resto: el nombre y el icono del servidor aliado como autor, el
  mensaje del solicitante como descripcion, y **su foto de perfil de miniatura**,
  igual que el resumen de un ticket de compra, para ver de quien es sin leer.

El icono del servidor aliado sale de la misma consulta a la invitacion que ya se
hacia para contar miembros, asi que no cuesta una peticion mas. Si el solicitante
no se puede cargar (se fue, borro la cuenta, la API falla) la alianza **se
publica igual, sin foto**: ya estaba aprobada, y perderla por no poder pintar un
avatar seria cambiar lo importante por lo decorativo.

La tarjeta de revision del ticket lleva esa misma foto de perfil.

Los **dos** pasos comprueban que quien pulsa es owner. El segundo no se fia de
que su boton solo exista en un mensaje efimero: el customId viaja por Discord, y
eso seria fiar el permiso de donde esta el boton en vez de quien lo pulsa.

**Se publica sin permitir menciones** (`allowedMentions: { parse: [] }`). El
texto lo escribio alguien de fuera: sin eso, un `@everyone` metido en su mensaje
de alianza haria que el bot mencionara al servidor entero justo al aceptarla.

Publicado, pasan tres cosas:

- El solicitante recibe el aviso **en publico dentro de su ticket**, mencionado y
  con enlace directo a su mensaje ya publicado.
- La tarjeta de revision pasa a decir **ALIANZA ACEPTADA** y **pierde el boton**,
  asi que un segundo clic no puede publicar lo mismo otra vez. Se retoca el
  contenedor que ya hay en lugar de rehacerlo: la captura vive ahi dentro como
  adjunto, y reconstruir la tarjeta desde el texto la perderia.
- Queda `aceptadoEn` en el fichero. Eso es lo que impide republicar de verdad —
  el antispam de 10 s solo tapa el doble clic.

Si el canal de aliados no se puede abrir, **no se marca como aceptada** y se
dice: lo contrario dejaria una alianza dada por publicada que no existe.

## Venta de seguidores (apagada)

`config.FEATURES.SEGUIDORES` esta en **false**: ya no se venden seguidores. No
se ha borrado nada — el codigo entero sigue en el repo y sus tests siguen
pasando, asi que no se pudre mientras este apagado. **Volver a venderlos es
ponerlo en true y reiniciar.**

Apagado cierra las **cuatro** entradas por las que se podia empezar una venta.
Hacen falta las cuatro: dejarse una deja la venta medio abierta.

| Entrada | Apagada |
|---|---|
| La linea del panel de tickets | No aparece |
| El boton del panel | No existe |
| El panel del canal de seguidores | No se publica ni se reedita |
| Un clic desde un panel viejo sin reeditar | Responde que la venta esta cerrada |

La linea y el boton salen ahora de **una sola lista** (`OPCIONES` en
`panel.js`). Antes eran dos listas escritas a mano, y apagar una opcion habria
dejado el panel anunciando algo que ya no tiene boton.

### Lo que NO apaga: los tickets ya abiertos

Se corta la entrada, no lo que ya empezo. Los botones `seg_*`, su desplegable
de plataforma, sus modales, el registro de pedidos y el flujo de resenas siguen
funcionando con el tipo `seguidores`. Es deliberado: alguien a medio pedido se
quedaria con un ticket muerto y sin forma de terminarlo.

El panel que ya estuviera publicado en el canal **se queda como este**: borrarlo
por nuestra cuenta seria tirar un mensaje del canal sin que nadie lo haya
pedido, y su boton ya responde que la venta esta cerrada. Si no lo quieres a la
vista, esconde el canal.

## Fidelidad, estadisticas y reseñas

### /compras · /robuxgastados · /miscompras

| Comando | Que enseña | Visible |
|---|---|---|
| `/compras` | Compras completadas en el servidor y por cuantos clientes, mas las tuyas | Publico |
| `/robuxgastados` | Robux entregados en el servidor, mas los tuyos | Publico |
| `/miscompras` | Tu barra de fidelidad, cuantas te faltan y tus descuentos guardados, con tu nombre | Publico |

Los tres leen del **mismo registro que el ranking de compradores**
(`robuxLeaderboard.json`): compras completadas, sin duplicados y reconstruidas
desde el canal de pedidos. Ninguno puede dar una cifra distinta del ranking.

### Descuento por fidelidad (`utils/fidelidad.js`)

Cada `FIDELIDAD.CADA` compras (5) se gana un **`FIDELIDAD.DESCUENTO`% (15%) para
una compra**, y el cliente **elige en cual**: en la confirmacion de cualquier
compra con un descuento guardado salen tres botones — *Usar mi 15% y
continuar*, *Continuar sin descuento* y *Cancelar*. Vale en comunidad y en
gamepass, **solo en compras de hasta `FIDELIDAD.MAX_ROBUX` (5,000) Robux**: en
una mas grande no se ofrece, se avisa y el descuento se queda guardado.

- **Una compra cuenta al confirmarse el pago** (PAGO REALIZADO), lo mismo que
  cuenta el ranking. La compra en la que se usa el descuento tambien cuenta para
  el siguiente.
- **El descuento se gasta al confirmarse el pago, no al abrir el ticket.** El
  ticket solo lo lleva marcado en su topic; si se cierra sin pagar, el cliente
  lo conserva.
- **No se combina con cupones.** Con un cupon valido no se ofrece, y se le dice
  que se queda guardado.
- Se vuelve a comprobar al pulsar *Usar*: si entre medias ya no lo tiene, el
  ticket se abre sin el y se avisa.
- Los descuentos **usados** van en `fidelidad.json`, no en el ranking: el
  ranking se borra y se rehace en cada arranque, y con el se perderian — cada
  despliegue devolveria los usados.

**Solo cuentan las compras de despues de activarlo** (`FIDELIDAD.RETROACTIVO:
false`). El ranking guarda todo el historial, y contarlo entero daria a un
cliente con 30 compras seis descuentos de golpe. Al arrancar por primera vez el
bot apunta cuantas llevaba cada cliente (la base) y cuenta desde ahi — y lo hace
**despues** de reconstruir el ranking, porque una base tomada sobre un ranking a
medias valdria 0 y regalaria el historial. Se eligio asi porque es lo
reversible: ponerlo en `true` mas tarde le da a cada cliente lo suyo, mientras
que un descuento ya usado no se puede retirar.

El ticket de compra lleva la **barra verde** (🟩🟩🟩⬜⬜ 3/5) con lo que pasara al
completar esa compra.

### Reseñas con estrellas (`utils/reviewFlow.js`)

La valoracion son **cinco botones**, de ⭐ a ⭐⭐⭐⭐⭐: un clic y valorado. Antes era
un boton que abria un formulario con numero y comentario obligatorio. El boton
viejo de los DMs ya enviados ahora enseña las estrellas.

Hay **`RESENAS.PLAZO_HORAS` (12) horas** para valorar. Pasado el plazo:

- las estrellas se apagan y dicen que el plazo termino, tambien si alguien pulsa
  una antes de que pase la revision;
- el anuncio del canal de reseñas pasa de *Esperando la valoracion* (ya no hay
  "???") a **Entrega verificada · el cliente no dejo valoracion**.

**No se inventa una reseña a nombre del cliente.** Quien lee el canal de reseñas
decide si comprar fiandose de que cada una la escribio un cliente real. Lo que
si se enseña, porque es cierto, es que la compra se entrego.

El plazo no va con un `setTimeout` de 12 horas — no sobreviviria a los
reinicios. Se revisa al arrancar y cada 10 minutos a partir de la fecha
guardada de cada peticion.

## Sistema de invitaciones

Cuenta a quien invita cada miembro, para premiar a quien trae clientes nuevos.
Datos y reglas en `utils/invitaciones.js`; la parte de Discord en
`utils/invitesTracker.js`. Ajustes en `config.INVITACIONES`.

- **Quien invito:** se guardan los usos de cada invitacion y, al entrar
  alguien, se mira cual subio. Tambien detecta la URL personalizada (vanity) y
  las invitaciones que se borran al gastar su ultimo uso. Si no se puede saber
  (dos entradas a la vez), **no se adivina**: queda como desconocida. Necesita
  el permiso *Gestionar servidor* y el intent `GuildInvites`.
- **Que no cuenta:** cuentas de menos de 7 dias, cuentas de menos de 30 dias
  sin foto, rafagas (3 cuentas jovenes en 10 min por la misma persona), la
  propia invitacion, y quien ya habia entrado antes. Si un invitado se va,
  deja de sumar (tambien si se fue con el bot apagado: se revisa al arrancar).
- **Canal** `CHANNELS.INVITACIONES`: cada entrada se anuncia (sin pings) y el
  **leaderboard queda siempre al final**: si llega otro mensaje, se publica de
  nuevo abajo y se borra el viejo. Muestra el top 10 de la semana y el top 10
  de siempre. **Sin premios.**
- **Semana:** se cierra el lunes a las 00:00 (hora del centro de Mexico) sin
  anuncio: el top semanal vuelve a cero. Se revisa al arrancar y cada 5 min.
- **`/invitaciones [usuario]`** (publico): las de la semana, las de siempre, el
  puesto, el detalle de las que no cuentan y quien lo invito.
- **Persistencia:** todo en `DATA_DIR/invitaciones.json` (el volumen). Cada
  cifra se calcula a partir de los registros de entrada, no hay contadores
  sueltos que puedan descuadrarse.

## Tickets de compra inactivos

`utils/ticketInactivo.js`, ajustes en `config.TICKET_INACTIVO`.

- La **primera hora** despues de abrir un ticket de compra no pasa nada.
- Pasada esa hora, si el cliente **no ha escrito ningun mensaje** y **no hay un
  pago pendiente o confirmado**, se le avisa (con mencion) con una barra que se
  vacia en **12 horas**. Se edita cada hora.
- Si escribe lo que sea o su pago pasa a revision, el contador **se detiene
  para siempre** y el aviso lo dice.
- Si se acaba el plazo, se avisa en el canal, se le manda un DM y el canal se
  borra.
- Las 12 horas cuentan desde el aviso: si el bot estuvo apagado, el cliente
  sigue teniendo su plazo completo. Si no se pueden leer los mensajes del
  ticket, no se cierra nada.
- Se revisa al arrancar y cada 5 minutos; el estado vive en
  `DATA_DIR/ticketsInactivos.json`. El pago en marcha tambien se reconoce por el
  nombre del canal (`pago-revision`, `pago-<usuario>`), que sobrevive a los
  reinicios.

## Compra de Robux: comunidad y gamepass

El panel de tickets tiene dos botones de compra: **robux-comunidad** (el de
siempre, entrega por comunidad de Roblox) y **robux-gamepass** (el cliente crea
un gamepass y 7x se lo compra). Los dos siguen el mismo camino, en
`handlers/compraFlow.js`:

1. **El formulario**: usuario de Roblox y cantidad (y cupón, solo comunidad).
   Ya **no pregunta si perteneces a una comunidad**: lo calcula el bot.
2. **La confirmación**: el bot busca esa cuenta en Roblox y se la enseña, con
   **su foto de perfil**, su nombre visible, su @usuario y su ID — y, por
   comunidad, **en qué comunidades está y si ya puede recibir**. Solo al pulsar
   **Continuar** se abre el ticket.
3. **El ticket**.

### Por qué la confirmación

Antes el ticket se abria con lo que se tecleara, y un usuario con una letra mal
no se veia hasta que el owner iba a enviar los Robux a una cuenta que no
existia — o que existia y era de otra persona. Ahora un usuario que no existe
**no abre ticket**, y uno que existe se le enseña para que diga si es el suyo.

Lo que se escribio en el formulario espera en `utils/pedidosPendientes.js`,
**en memoria y 10 minutos**: es una ventana corta, y si el bot se reinicia en
medio solo pasa que la confirmacion dice que caduco. Cada pedido:

- es **de quien lo envio** — otra persona no lo puede confirmar aunque tenga el
  boton (el customId viaja por Discord);
- se **consume al pulsar Continuar** — dos clics no abren dos tickets;
- se **anula** si la misma persona envia otro formulario: vale el ultimo.

El ticket guarda el **nombre real** que devuelve Roblox, con sus mayusculas, no
lo tecleado.

### El cupon

Se **enseña** en la confirmacion pero **no se gasta** ahi: si la persona
cancela, no puede haberse quedado sin un uso. Se vuelve a comprobar al abrir el
ticket —entre medias alguien pudo gastar el ultimo— y se gasta entonces. Por
gamepass no hay cupon: los cupones se pensaron para la tabla de comunidad, y
sobre el precio de gamepass un 20% podria dejar la venta por debajo de coste.

### Lo que no cambia

Los dos se guardan con el tipo de ticket **`comprar`**, igual que el Headless:
de ese tipo cuelga el boton de **PAGO REALIZADO** del owner, el "PAGO EXITOSO"
del cliente, el registro de pedidos y el ranking. Lo que los distingue es el
nombre del canal (`robux-comunidad-0001`, `robux-gamepass-0001`) y
`pedido.modo` en el topic.

Las etiquetas del resumen —**Usuario de Roblox**, **Robux a recibir**, **Precio
a pagar**— son las que lee `utils/orderNotify.js` para el registro y el
ranking, y siguen identicas en los dos. Los tests las comprueban con **las
mismas expresiones regulares** de orderNotify: si dejan de casar, las compras
dejarian de contar sin que nada avisara.

En gamepass, **Robux a recibir** es lo que de verdad llega a la cuenta (700 por
un gamepass de 1.000), no el valor del gamepass, que va en su propia linea
**Valor del gamepass**. Es lo que dice la etiqueta, y es lo que cuenta el
ranking.

El boton de comunidad conserva su customId `comprar`: es por el que el panel
se reconoce a si mismo para reeditarse en vez de publicar otro.

### El enlace del gamepass

El ticket de gamepass trae un paso propio: crear el gamepass por la **cantidad
exacta**, ponerlo a la venta y pegar el enlace con el boton **Agregar link del
gamepass**. El bot lo comprueba **contra Roblox** (`utils/gamepassInfo.js`) y
publica el resultado en el ticket:

| Comprobacion | Por que |
|---|---|
| Esta a la venta | Si no, no se puede comprar |
| Cuesta **exactamente** lo pedido | Uno de 1.500 en un pedido de 1.000 regala 500; uno de 500 entrega la mitad |
| Es **de la cuenta del comprador** | Si es de otra cuenta, o de un grupo, los Robux van ahi |

Lo pedido sale del **topic del canal**, no de la memoria: un ticket de gamepass
dura horas y tiene que sobrevivir a los reinicios. Por eso
`tickets.createTicket` acepta ahora un `pedido`, que se guarda anidado en su
propia clave para que nada de lo que traiga pueda pisar `userId` ni `type`.

Nada se rechaza solo: el bot enseña lo que no cuadra y quien compra el gamepass
es una persona. Pero lo que no cuadra se ve antes de pagar, no despues.

### Tarjeta con respaldo

La confirmacion necesita varios segundos de consultas a Roblox, asi que la
respuesta se difiere y luego se edita como tarjeta (botones dentro). Si un dia
Discord rechazara esa edicion, se usa un **embed clasico con los mismos datos**:
es la entrada al flujo de compra, y sin respaldo nadie podria abrir un ticket.

### Las filas del panel

Con dos botones de compra el panel ya tiene **5**, el maximo por fila de Discord.
Los botones se reparten en filas de 5, asi que volver a encender los seguidores
(`FEATURES.SEGUIDORES`) no tumba el panel: el sexto pasa a una segunda fila.

## Precios por gamepass

Panel en `CHANNELS.GAMEPASS` (`gamepass.js`), mismo molde que el de la
calculadora: Container de Components V2 con el texto, el GIF
(`7xCommunity_Gamepass_Discord.gif`) y dos botones **dentro del bloque**.

La entrega va al reves que por grupo: **el cliente crea un gamepass** en su
juego por el valor que va a comprar, y 7x se lo compra.

### Dos cifras, no una

Roblox se queda su comision (`GAMEPASS.TASA_ROBLOX`, hoy el **30%**) de toda
venta de gamepass, y **7x no la cubre**. Asi que hay dos numeros distintos y los
dos se enseñan siempre, en el panel y en las dos calculadoras:

| | |
|---|---|
| Lo que **paga** | Por el **valor del gamepass**: `GAMEPASS.PRECIO_POR_1K` por cada 1.000 |
| Lo que **recibe** | Ese valor menos la comision de Roblox |

Un gamepass de 1.000 cuesta $115 MXN y deja **700 Robux** en la cuenta. Dar solo
el primer numero seria cobrar por 1.000 y entregar 700 sin decirlo, y el cliente
tendria razon en quejarse. Por eso la segunda cifra esta en el panel, en el
ejemplo del panel, en las dos fichas de resultado y en su pie.

### El precio sale de config

`GAMEPASS.PRECIO_POR_1K` es la **unica** fuente: lo leen el panel, su ejemplo y
las dos calculadoras. Hay un test que **cambia el precio en caliente** y
comprueba que los cuatro sitios lo siguen — mirar el fichero no basta, porque un
115 escrito a mano da el mismo resultado mientras config diga 115, y el fallo
solo apareceria el dia que se suba el precio.

`MIN_ROBUX` y `MAX_ROBUX` son el rango que se vende por gamepass: **500 y
100.000**. Los dos salen de config y los lee tanto el panel como las dos
calculadoras.

### Las dos calculadoras

- **Presupuesto -> gamepass**: redondea **a la baja** y a multiplos de 10, para
  que el precio nunca pase del presupuesto y para no proponer un gamepass de
  2.173 Robux. Lo que sobra se dice, no se esconde. Un test recorre ~2.800
  presupuestos comprobando que el precio no se pasa en ninguno.
- **Cantidad -> precio**: el precio exacto de ese gamepass y lo que recibe.

Una entrada imposible (0, negativo, texto, fuera de rango) **no devuelve
precio**: un "$0 MXN" en pantalla pareceria una oferta.

### Tax cubierto

La segunda opcion: `GAMEPASS.PRECIO_CUBIERTO_POR_1K` (**$130**) por cada 1.000
Robux que **llegan** a la cuenta. El cliente crea un gamepass algo mas caro
(`gamepassParaRecibir`: 1.429 para que lleguen 1.000, siempre el minimo que
entrega lo pedido completo) y la comision la pone 7x.

- El panel y las dos calculadoras dan las dos opciones.
- **Antes de abrir el ticket** el cliente elige: tras el formulario sale
  "¿Cubrimos el tax?" con las dos opciones y su precio (`compra_tax:<token>:si|no`).
  En la confirmacion, "Cambiar opcion" (`compra_cambiar:<token>`) vuelve a la
  pregunta. Si el gamepass cubierto pasaria de `MAX_ROBUX`, el boton sale apagado.
- El topic guarda el **gamepass a crear** (`robux`) y `cubierto: true`: contra
  ese numero se comprueba el enlace.
- **Ahorro frente a comunidad** (`ahorroVsComunidad`, `limiteAhorro`): solo se
  menciona donde la tabla de comunidad es de verdad mas cara. Hoy, de 500 a
  2.400 Robux. Desde ahi la comunidad sale mas barata y no se presume de nada.

## Robux por Roblox Plus

Se envian con **"Enviar Robux"**, la funcion de Roblox Plus, desde la cuenta de
7x: llegan **completos**, sin comision. Precios y limites en `config.PLUS`
(`utils/plusPrecios.js`): **$140** por cada 1.000, de 500 a **5.000** (el
limite diario de envio de Roblox), de 25 en 25 (Roblox envia en paquetes de 25,
50, 100 y 200).

- **Panel de precios** en `CHANNELS.PLUS` (`plus.js`, canal
  `💎・：precio-robux-plus`): precio, requisitos, stock y dos calculadoras
  (`plus_dinero`, `plus_robux`).
- **Apartado `robux-plus`** en el panel de tickets (`comprar_plus`), apagable con
  `/ticketactive`. La confirmacion avisa **antes del ticket**: cuenta
  **verificada** (verificacion de edad de Roblox), los envios son finales y
  **si su cuenta no puede recibir, no hay reembolso**, y depende del stock. El
  boton es "Entiendo, continuar".
- **Stock**: el bot no lo cuenta. En el ticket, `plus_stock` ("Preguntar stock",
  solo quien abrio el ticket, una vez cada 10 min) menciona al owner con la
  cantidad; el owner responde con `plus_hay_stock` / `plus_sin_stock` (solo
  admins). Sin stock, el pedido se envia en cuanto haya.
- Ticket `robux-plus-NNNN`, tipo `comprar`, `pedido.modo = 'plus'`: mismas
  etiquetas del resumen, asi que registro, ranking y fidelidad funcionan igual.

## Precios en USD

Se cobra en MXN; el USD va al lado como **referencia** (`utils/divisas.js`,
`config.DIVISAS`):

- En las calculadoras de comunidad, gamepass y Plus: campo **En dolares**.
- En la confirmacion, en la eleccion del tax y en el ticket: una linea
  `-# 💵 En dolares: ≈ $X USD · se paga en MXN` debajo del precio. En el ticket
  va **fuera** del bloque de codigo del precio, que es lo que lee
  `utils/orderNotify.js`.
- Los paneles fijos no lo llevan: el tipo de cambio cambia y obligaria a
  reeditarlos sin parar.

El tipo de cambio sale de `open.er-api.com` (sin clave) al arrancar y cada
`REFRESCO_HORAS` (6), y el ultimo bueno se guarda en `DATA_DIR/divisas.json`.
Dar un precio nunca espera a la red. Respuestas fuera de
`USD_MXN_MIN`..`USD_MXN_MAX` se descartan; sin ningun dato se usa
`USD_MXN_RESPALDO`.

## Promociones con /promocion

Crea ofertas como "3,000 Robux por $200 MXN, máximo 3 compras por usuario, durante 2 días". Solo owners.
No es lo mismo que `/promos` (los MD a clientes) ni que `/offer` (cupones).

| Subcomando | Qué hace |
|---|---|
| `crear` | `robux`, `precio`, `limite` por usuario, `duracion` (`12h`, `3d`, `1d 12h`, `1 semana`) y `entrega` (comunidad, gamepass con tax cubierto o Plus). Opcionales: `nombre`, `stock` total, `canal`, `mencion`, `imagen`. Enseña una vista previa privada: nada se publica hasta pulsar **Publicar**. |
| `lista` | Activas y últimas terminadas: ventas, apartadas e ingresos. |
| `gestionar` | Panel de una promoción: estado, ventas, ingresos y botones para pausarla, reanudarla, terminarla o quitarla. |
| `pausar` / `reanudar` | Detiene o vuelve a abrir las compras. El tiempo sigue corriendo y la publicación dice que está en pausa. |
| `extender` | Suma tiempo a una activa (máximo 90 días desde hoy). |
| `terminar` | La cierra antes de hora; la publicación queda como terminada. Pide confirmación. |
| `quitar` | La cierra y borra su publicación (también una ya terminada). Pide confirmación. |

- El precio "normal" tachado sale de las tablas de cada entrega. Si el precio no rebaja nada, no se crea.
- Cada ticket es **una** compra. La plaza se aparta al abrir el ticket y cuenta como venta al confirmar el pago (PAGO REALIZADO o `/pagoverified`). Si el ticket se cierra sin pagar, vuelve.
- Un ticket abierto antes de que termine, se pause o se quite conserva su precio y se puede pagar.
- Quitar no borra el registro: las ventas siguen en `lista`.
- No se combina con cupones ni con el descuento de fidelidad. La compra sí suma para fidelidad y ranking.
- Se cierra sola al llegar su hora o al venderse la última plaza: la tarjeta pasa a "terminada" y su botón se apaga.
- Creación, ventas y cierre quedan en el registro `promociones`.

Datos en `ofertas.json` y las imágenes en `ofertas/`, dentro de `DATA_DIR`. Código: `utils/ofertas.js`, `utils/ofertaPanel.js` y `handlers/promocionFlow.js`.

## Rebajas por comunidad con /rebaja

Un precio por cada 1,000 Robux que **solo vale recibiendo desde una comunidad** (por ejemplo, Coco's Scoops Studios a $100 por 1,000). Las compras por comunidad desde el panel de tickets siguen con la tabla normal. Solo owners.

| Subcomando | Qué hace |
|---|---|
| `crear` | `comunidad` y `precio_1k`. Opcionales: `minimo` (500), `maximo`, `tope` (Robux totales, por ejemplo los fondos del grupo), `nombre`, `canal`, `mencion`, `imagen`. Vista previa privada antes de publicar. |
| `lista` | Activas y últimas: ventas, Robux vendidos, apartados e ingresos. |
| `gestionar` | Panel con Pausar/Reanudar, Terminar, Quitar y el enlace a la publicación. |
| `pausar` / `reanudar` / `terminar` / `quitar` | Lo mismo, directo. Terminar y quitar piden confirmación. |

- El precio lo decides tú: no se bloquea aunque en algunas cantidades la tabla normal sea más barata (la tabla baja mucho en algunas, por ejemplo 6,700 = $736). La vista previa avisa desde qué cantidad pasa, y en esas cantidades no se enseña precio tachado ni ahorro. Sin `maximo`, el máximo es 10,000.
- La tarjeta, la confirmación y el ticket dicen que solo vale para esa comunidad. El ticket se llama `rebaja-<comunidad>-NNNN`.
- Antes de abrir el ticket se comprueba que el cliente lleve los días que pide esa comunidad (3 en las verificadas, 14 en las demás). Si no, no hay ticket. Si Roblox no contesta, se deja seguir con un aviso.
- Si la comunidad está apagada (`/groupactive`), no se puede comprar.
- Cantidades de 100 en 100. Lo pedido se aparta del tope al abrir el ticket, cuenta como venta al confirmar el pago y vuelve si el ticket se cierra sin pagar. Sin tope no hay límite de Robux.
- Una rebaja activa por comunidad. Dura hasta que la termines o la quites, o hasta agotar el tope.
- No se combina con cupones ni con la fidelidad. Registro en `promociones`.

Datos en `rebajas.json` e imágenes en `rebajas/`, dentro de `DATA_DIR`. Código: `utils/rebajas.js`, `utils/rebajaPanel.js` y `handlers/rebajaFlow.js`.

## Promociones por MD

`utils/promociones.js`, configurado en `config.PROMOS`. Dos mensajes
automaticos a quien ya compro, como tarjeta con un boton **Comprar en 7x** (al
panel de compra; si ya no esta en el servidor, a la invitacion) y otro **No
recibir promociones**:

- **Resumen**: `DIAS_RESUMEN` (1) dia despues de cada compra, lo que ahorro en
  ella y en total frente a Roblox. Solo de compras hechas desde que existe el
  sistema (`inicio` en disco) y dentro de una ventana de 5 dias: el primer
  arranque no manda resumenes de compras viejas.
- **Recordatorio**: tras `DIAS_INACTIVO` (14) dias sin comprar, los precios de
  hoy (solo de los apartados activos) y su ahorro acumulado. Como mucho uno
  cada `DIAS_ENTRE_AVISOS` (14).

El ahorro se calcula contra `PRECIO_ROBLOX_POR_1K` (**$249 MXN** por 1.000, el
precio de Roblox en tarjeta en Mexico) y solo se enseña si es positivo. Los
datos salen del ranking de compradores, que guarda Robux y precio de cada
pedido (`detalle`) y se reconstruye desde el registro de pedidos en cada
arranque.

- **Sin rafagas**: una ronda cada `REVISION_MIN` (20) min, como mucho
  `MAX_POR_RONDA` (4) MDs, el mas atrasado primero y uno por persona y ronda.
- **Fallos** (MDs cerrados): se apuntan igual, para no reintentar en cada ronda.
- **Registro**: cada envio, fallo, baja y alta va al canal `📨・promociones-log`
  (categoria de registros privada), con la mencion y el id del cliente.
- **Baja/alta**: `promo_baja` / `promo_alta` desde el propio MD. Las bajas viven
  en `DATA_DIR/promociones.json`.
- **`/promos estado`** (clientes, bajas, enviados en 7 dias, pendientes) y
  **`/promos prueba`** (te manda el recordatorio a ti, sin apuntar nada). Solo
  owner. Para apagarlo todo: `PROMOS.ACTIVO = false`.

## Calculadora de Robux

El panel de `CHANNELS.CALC` (`calc.js`) es un Container de Components V2, como
el de tickets: barra gris a la izquierda y, **dentro del mismo bloque**, el
texto y los dos botones. Antes era un embed clasico, y un embed no admite
botones — quedaban colgando debajo del marco.

### Lo que hay que cuidar al convertir un embed en tarjeta

**Un mensaje V2 no tiene `embeds`.** La deteccion del panel exigia
`msg.embeds.length > 0`, y con la tarjeta eso no se cumple nunca: cada arranque
habria publicado otro panel. No avisa de nada — el bot arranca bien, no hay
error en consola y el canal se va llenando de calculadoras. Ahora se reconoce
por el `customId` del boton, que es lo unico que no cambia al retocar el texto.

**El panel viejo sigue ahi.** El que esta publicado y fijado hoy es un embed, y
tiene que encontrarse igual para convertirlo en su sitio en vez de dejarlo
huerfano al lado del nuevo. Por eso la deteccion mira tambien el texto y el
titulo del embed. De eso se encarga `v2.editOrRecreate`: intenta el edit que le
anade el flag V2 y, si Discord lo rechaza, sustituye el mensaje y lo vuelve a
fijar.

**Los `customId` no cambian** (`calc_dinero`, `calc_robux`): son los que enruta
`handlers/buttons.js` y los que su guarda de canal nombra para que solo
funcionen en el canal de la calculadora.

De paso la busqueda pasa a mirar **los fijados primero**, como el resto de
paneles: buscar solo en los ultimos 100 mensajes acaba duplicando el panel en
cuanto el canal acumula mas de 100 por encima.

### El GIF

`7xCommunity_Comunidad_Discord.gif` (800x450, 9,2 MiB) va **dentro del bloque**,
entre el texto y los botones. Se sube como adjunto y se referencia con
`attachment://`, igual que en `panel.js` y `anuncio.js`: una URL de la CDN de
Discord viene firmada y caduca, asi que no sirve.

`pickBanner` le mete el **hash del fichero en el nombre**, y eso es lo que deja
ver a `isUpToDate()` que el GIF ha cambiado para reeditar el panel — y, al
reves, no resubir 9 MB en cada arranque cuando no ha cambiado nada.

El limite de subida de Discord son **10 MiB**: si alguna vez se cambia por otro
mas pesado, el panel dejara de publicarse. Hay un test que lo vigila. Y si el
fichero faltara, el panel sale igual pero sin GIF.

## /avatar — la ficha de un usuario de Roblox

```
/avatar usuario:sombrapapoi
```

Su avatar en grande, el nombre con la insignia de **Premium** si la tiene, y
abajo, en gris, **seguidores · amigos · siguiendo**.

Es un embed clasico y no una tarjeta V2 a proposito: el **pie** de un embed ya
se pinta pequeno, en gris y debajo de la imagen, que es justo donde van los tres
numeros. En un contenedor habria que imitarlo a mano.

El **nombre va en la descripcion** como encabezado, no en `setTitle()`. Es el
mismo motivo de siempre: Discord no pinta los emojis del servidor en el titulo
de un embed, y la insignia de Premium saldria como `<:premium:123>` en crudo.
Por lo mismo, el pie no lleva emojis.

### Roblox Plus: el unico dato que no es publico

Roblox renombro **Premium** a **Plus** el 30 de abril de 2026. El campo de la
API sigue llamandose `premium`, y ahi se respeta el nombre de Roblox; de cara al
usuario, Plus.

La API abierta **no** publica la suscripcion de nadie:
`premiumfeatures.roblox.com` pide sesion. El unico camino sin cookie es **Open
Cloud** (`GET /cloud/v2/users/{id}`), y hacen falta dos cosas:

1. **El permiso `user.advanced:read`** en la misma API key que ya se usa para
   las membresias de comunidad. En
   [create.roblox.com/dashboard/credentials](https://create.roblox.com/dashboard/credentials),
   editar la key y anadir el sistema **`users`** (en plural; el buscador filtra
   por nombre de sistema, asi que escribir el scope entero no encuentra nada).
   No hay que tocar codigo ni volver a desplegar.
2. **El emoji del logo**, en `config.ROBLOX_PLUS_EMOJI`. En null la insignia
   sale como texto (`PLUS`), que es lo correcto mientras no haya emoji: mejor
   eso que un `<:plus:123>` en crudo.

Si la key no tiene el permiso, el dato llega como `null` y **la insignia
simplemente no sale** — nunca como "no tiene Plus". `null` es "no se sabe", y
colgarle a alguien ese cartel por un fallo de permisos es afirmar algo que no se
ha comprobado, y en pantalla se veria igual que un dato real. Se avisa **una
vez** por arranque en consola, no en cada uso.

Lo mismo con los tres numeros: el que no se pueda consultar sale como **"—"**,
no como 0. Decir que alguien tiene 0 amigos porque Roblox no contesto es
inventar.

### El fondo de avatar: `includeBackground`

Roblox devuelve el **Avatar Background** equipado ya compuesto con el outfit y
con la pose que el usuario tenga puesta en su miniatura, todo en un PNG. No hay
que componer nada ni hace falta una libreria de imagen.

La clave es que **hay que pedirlo**: el parametro `includeBackground` de
`thumbnails.roblox.com/v1/users/avatar` va en `false` por defecto, y sin el la
imagen vuelve transparente. No aparece en el Creator Hub; esta en el esquema que
publica el propio servicio, en `thumbnails.roblox.com/docs/json/v1`, junto con
`includeProfileFrame` para los headshots.

En `getAvatarImage` el parametro tambien va en **false por defecto**, igual que
en la API de Roblox: `/outfit` lleva tiempo ensenando el avatar recortado sobre
el fondo del embed, y activarlo para todos cambiaria ese comando sin que nadie
lo haya pedido. `/avatar` lo pide explicitamente, y a `720x720`.

Quien no tenga fondo equipado recibe la imagen transparente de siempre: el
parametro no falla, simplemente no hay nada que pintar. Se puede saber cual es
cual por la URL — la de la CDN lleva el sufijo `-Png-Background`.

## /crypto — dinero a cripto al cambio de ahora

```
/crypto cantidad:3579 moneda:Bitcoin (BTC) [divisa:MXN|USD] [visibilidad:Solo yo|Todos]
```

Dice cuanta cripto son esos pesos (o dolares) ahora mismo, a cuanto esta la
moneda y la direccion de 7x, con un boton para copiarla. **Por defecto lo ve
solo quien lo usa**; con `visibilidad: Todos` se publica en el canal.

Las monedas se derivan de `metodos.js`, la misma lista con la que se cobra:
anadir una cripto al panel de pagos la pone en el comando sola, y no se puede
ofrecer una que 7x no acepte. El boton de copiar reutiliza el customId de los
botones del panel de pagos, asi que lo atiende el handler que ya existia.

El precio sale de **CoinGecko**, que da MXN y USD directamente — encadenar un
tipo de cambio seria un error mas que cometer. No pide clave.

### Nunca se inventa un precio

Es dinero. Sin dato, el comando lo dice y no pinta nada; un numero aproximado
"por no dejarlo vacio" acabaria cobrando de menos o de mas. Si la API no
contesta pero hay un precio reciente se usa **diciendo de cuando es**, y pasados
**10 minutos** ya no: ahi se prefiere no dar numero.

Un 429, un 500, un cuerpo vacio o un JSON roto caen todos en "no se pudo
consultar", nunca en un precio a medias.

### Dos detalles de implementacion

- **No difiere.** El flag de Components V2 no se puede anadir al editar una
  respuesta ya diferida, asi que la tarjeta obliga a contestar dentro de los 3 s
  de Discord. Por eso la consulta lleva un tope de **2,5 s** (medido: CoinGecko
  tarda ~250 ms) y una **cache de 60 s** que ademas protege el limite de la API
  gratuita de un comando que se usa en rafaga. Las dos divisas se rellenan de la
  misma respuesta, asi que cambiar de divisa no gasta otra peticion.
- **Los decimales se adaptan al valor.** 0,0024 BTC y 20,75 UNI son el mismo
  dinero: con decimales fijos uno sale como "0,00" y el otro con ceros de
  relleno.

## Notificador de Roblox (catálogo oficial)

Publica en un canal todo lo nuevo del catálogo **oficial** de Roblox (creador
Roblox, id 1) y menciona a `config.ROBLOX_NOTIFIER.MENCION_USER_ID`:

| Aviso | Cuándo |
|---|---|
| Nuevo Item | Un item oficial que no se había visto, creado hace menos de `EDAD_MAX_NUEVO_HORAS` (incluye los que salen offsale) |
| Nuevo Limited | Lo mismo, pero Limited / Limited U / Collectible (con stock y límite por usuario) |
| Ya a la venta | Un item que estaba offsale y ahora se puede comprar |
| Cambio de precio | Un item a la venta que cambia de precio |
| Limited en oferta | La reventa más barata de un Limited oficial baja y queda ≥ `OFERTA_DESCUENTO_MIN` bajo su RAP |

Cada aviso lleva imagen del item, ID, precio, fecha de creación, tipo,
propiedades y botones directos a Roblox. Todo sale de APIs oficiales
(`catalog.roblox.com/v2/search`, `marketplace-sales`, `thumbnails`).

- `/notifier canal #canal` — elige el canal y lo activa (solo owner)
- `/notifier on` / `off` — enciende o apaga los avisos
- `/notifier estado` — configuración y cuánto está vigilando
- `/notifier prueba` — manda el item oficial más reciente como ejemplo

El primer ciclo sólo memoriza el catálogo (no anuncia 120 "nuevos" falsos). El
estado va a `data/robloxNotifier.json`. Los emojis se dibujan y suben con
`node scripts/notifierIconos.js --subir`; sus ids van en
`config.ROBLOX_NOTIFIER.ICONOS`. Umbrales e intervalos, en el mismo bloque.

## Seguridad y registros

### Canales de registro
Al arrancar, el bot crea una categoría privada **🔒 Registros 7x** (sólo la ven
los owners de `config.ADMIN_IDS` y el bot) con `📝・mensajes-log`,
`📁・transcripciones` y `🛡️・seguridad-log`. Sus ids se guardan en
`data/logCanales.json`; si se borra uno, se vuelve a crear. Para usar canales
existentes, pon su id en `config.LOGS.CANALES`.

### Mensajes editados y borrados
En `mensajes-log`: antes/después de cada edición, contenido completo de lo
borrado, **quién lo borró** (el autor o un moderador, según el registro de
auditoría), archivos re-subidos si el CDN aún los sirve, y los borrados
masivos con un .txt. Discord sólo entrega el contenido de mensajes escritos
después del último arranque del bot; si no, se registra que pasó sin contenido.
El aviso público de `handlers/messageDelete.js` sigue igual.

### Transcripciones de tickets
Al cerrarse un ticket (botón, `/close`, cierre tras el pago o por inactividad)
se guarda una copia HTML con aspecto de Discord en `transcripciones`, con
**las imágenes incrustadas** (los comprobantes no caducan), los datos del
pedido, participantes, duración y la **huella SHA-256** del archivo. El cliente
recibe una copia por MD (`TRANSCRIPCIONES.ENVIAR_AL_CLIENTE`). Si alguien borra
el canal a mano, se guarda una transcripción parcial con lo que hay en memoria.

### Anti-suplantación
Compara usuario, nombre visible y apodo de cada miembro con los owners, el bot
y `SUPLANTACION.NOMBRES_PROTEGIDOS`, **normalizados** (unicode, cirílico, leet,
acentos, separadores, letras repetidas), por igualdad, distancia de 1-2 letras
o contenido; más la regla "7x + palabra de staff". Se revisa al entrar, al
cambiarse el nombre y al arrancar sobre todo el servidor. El aviso en
`seguridad-log` trae botones **Aislar / Expulsar / Banear / Es legítimo**.
Copiar exacto el *nombre de usuario* (único) de un owner con una cuenta de
menos de `AISLAR_CUENTA_DIAS` días aísla solo, pero sólo en vivo (la revisión de
arranque nunca aísla). Staff con permisos de moderación está exento.

### Protección de los registros y anti-nuke
Todo lo que se publica en los canales de registro se guarda también en
`DATA_DIR/archivo/` (el Volume de Railway, fuera del alcance de Discord), con
los archivos comprimidos. Así borrar no pierde nada:
- **Mensaje de registro borrado** → se vuelve a publicar con la nota de quién lo borró.
- **Canal de registro borrado** → se recrea al momento y se restaura su contenido
  (transcripciones todas, con su archivo; mensajes y seguridad: los 50 últimos
  uno a uno y el resto en un .txt).
- **Categoría borrada** → se recrea y los canales vuelven dentro, privados.
- Borrado con el bot apagado → se recrea y restaura al arrancar.
- Siempre: aviso en `seguridad-log` y por MD a los owners con quién fue.

**Anti-nuke** (`config.PROTECCION`): quien borre 3 canales (que no sean tickets)
en 60 s se queda sin roles; a los owners de `ADMIN_IDS` sólo se les avisa.

Probado de verdad en el servidor con una categoría de prueba: borrar un
mensaje, un canal y la categoría restaura todo (archivo idéntico al original).

### /userinfo
Ficha de un miembro: perfil, fechas, insignias, Nitro (deducido: Discord no lo
expone a bots), boost con su insignia y la siguiente, mejoras del servidor,
roles, compras e invitaciones en 7x, y un **nivel de confianza** con sus
razones. Lo puede usar cualquiera, **excepto sobre los owners**.

Iconos: `node scripts/uiIconos.js --subir`, ids en `config.UI_ICONOS`. Las insignias
oficiales de Discord (badges, Nitro, los 9 niveles de booster) están en
`assets/insignias/` y se suben con `node scripts/insigniasEmojis.js`
(`config.INSIGNIAS_EMOJIS`).

## Quien puede hacer cosas de owner

`config.OWNER_ID` es el dueno: la persona concreta, la que sale nombrada en los
avisos del anti-estafa. `config.ADMIN_IDS` es **quien puede**, que ya no es una
sola persona.

Para dar permisos a alguien mas, anade su id a `ADMINS_EXTRA` en `config.js` y a
ningun otro sitio. La lista se construye desde `OWNER_ID`, asi que el dueno no
puede quedarse fuera de sus propios permisos por una errata.

`utils/permisos.js` es el UNICO sitio que decide:

| | Que responde |
|---|---|
| `esAdmin(userId)` | ¿puede hacer cosas de owner? |
| `esAdminDeInteraccion(interaction)` | lo mismo, desde un boton o un comando |
| `puedeGestionarTicket(userId, duenoDelTicket)` | el cliente manda sobre SU ticket; un admin, sobre cualquiera |

Antes ese chequeo estaba copiado a mano en once archivos
(`interaction.user.id !== config.OWNER_ID`). El problema de eso no era la
repeticion: era que olvidarse de UNO no da ningun error — esa accion se queda
siendo solo del dueno, en silencio, hasta que alguien la necesita y no puede.

Por eso `src/tests/permisos.test.js` **recorre el codigo** buscando
comparaciones sueltas contra `OWNER_ID` en `handlers/`, `utils/` y `main.js`. Si
alguien anade un comando nuevo con el chequeo copiado, el test lo caza. Se
permite nombrar `OWNER_ID` para MENCIONAR al dueno (`<@${config.OWNER_ID}>`),
que no es decidir nada.

### Los ids se comparan como cadena, siempre

Un snowflake de Discord tiene 17-20 digitos y NO cabe exacto en un numero de
JavaScript. Si un id llegara ya convertido a numero, volverlo a cadena no lo
arregla: la precision se perdio antes (`620310742138224661` como numero vale
620310742138224700). El modulo no intenta recuperarlo — simplemente no coincide
y deniega, que es el lado correcto en el que equivocarse.

## Metodos de pago

Un Container de Components V2 en `CHANNELS.METODOS`: el GIF, el texto y los
CINCO BOTONES dentro del mismo bloque. Antes era un embed con un desplegable
colgando debajo.

| Boton | Que enseña |
|---|---|
| Cripto | BTC, ETH, LINK, LTC y UNI, cada una con su direccion y su red |
| Transferencia | Cuenta de Mercado Pago, titular y banco |
| Deposito OXXO | El codigo QR |
| Gift Card Eneba | Enlace de compra |
| Gift Card Amazon | Enlace de compra (Amazon Mexico) |

### La respuesta es EFIMERA

Pulsar un boton responde **solo a quien lo pulso**. No es un detalle estetico:
una cuenta bancaria y cinco direcciones de cobro escritas en un canal abierto
las lee cualquiera, para siempre, y no se pueden "despublicar".

`/pagos` es la excepcion, y a proposito: ese lo usa el staff DENTRO de un ticket
para enseñarle los datos al cliente, asi que su respuesta es publica. El
contenido sale de la misma funcion (`buildDetallePayload`), asi que no hay dos
versiones de una cuenta bancaria que puedan desincronizarse.

### Las direcciones de cobro

Viven en `metodos.js`, juntas y en un solo sitio, porque **son dinero**: un
caracter de mas o de menos manda el pago de un cliente a la nada, y en una
blockchain eso no se deshace ni se reclama.

Por eso `src/tests/metodos.test.js` comprueba su FORMATO en cada `npm test`:
longitud exacta, alfabeto valido por moneda (bech32 para BTC/LTC, hex para las
EVM) y que no haya dos iguales. No valida el checksum —haria falta una
libreria— pero caza lo que de verdad pasa al copiar y pegar: que se quede un
caracter por el camino. La cuenta de Mercado Pago se comprueba igual: 18
digitos.

ETH, LINK y UNI son tres direcciones EVM **distintas entre si**, no
intercambiables, y el mensaje lo avisa: enviar una moneda a la direccion de otra
o por otra red pierde el pago.

### Botones para copiar

Cada tarjeta lleva botones que entregan el dato **pelado**, sin markdown ni
embed alrededor: cinco en la de cripto (uno por moneda), dos en la de
transferencia (cuenta y titular) y uno en cada gift card (el enlace).

No es comodidad: en el movil, seleccionar una direccion de cripto dentro de un
embed es incomodo y facil de hacer mal, y **media direccion copiada es un pago
perdido**. Un mensaje de texto plano se copia de un toque.

Todo lo copiable sale del objeto `COPIABLES`, construido desde `CRIPTO`,
`CUENTA` y los dos enlaces. Antes la cuenta de Mercado Pago estaba escrita DOS
veces —en `metodos.js` y otra vez a mano en `handlers/buttons.js`—, asi que
cambiarla en un sitio dejaba al boton de copiar entregando la vieja. El test
comprueba que lo que entrega cada boton es EXACTAMENTE lo que dice su embed, y
que ningun dato de pago siga copiado en `handlers/buttons.js`.

### El GIF y los tickets

El panel del canal lleva el GIF; los tickets mandan **el mismo bloque sin el**.
Son 6,5 MiB: en el canal se suben una vez y se quedan, pero en un ticket serian
6,5 MiB de subida y varios segundos de espera por cada cliente, para una
decoracion que ya vio en el canal. El texto y los botones son identicos. Si
alguna vez se quiere con GIF, `buildMetodosPayload({ conBanner: true })`.

Los tres tickets que mandan metodos de pago (compra de Robux, Headless y
seguidores) usan ese mismo bloque, asi que cambiar un dato de pago se hace en un
solo sitio.

### Anadir un metodo

Se escribe en el objeto `METODOS` de `metodos.js` y en ningun otro sitio: de ahi
salen el boton del panel, su enrutado en `handlers/buttons.js` y las opciones de
`/pagos`. No se puede quedar a medias.

## Ejecutar





```bash
npm start
```

## Notas

- El bot envía un mensaje principal al canal especificado al iniciar.
- Evita tickets duplicados por usuario.
- Los tickets se cierran automáticamente después de confirmar pago.