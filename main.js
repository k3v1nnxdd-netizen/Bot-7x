'use strict';

require('dotenv').config();

// ── Service mode ─────────────────────────────────────────────────────────────
// Lets this same repo run as two separate Railway services from the exact
// same entrypoint (`node main.js`):
//   SERVICE_MODE=bot → starts ONLY the Discord bot (gateway client + login)
//   SERVICE_MODE=api → starts ONLY the Express API (src/api/server.js)
// SERVICE_MODE unset (any other environment, e.g. local dev) → both start,
// exactly like before this split — nothing changes there.
const SERVICE_MODE = (process.env.SERVICE_MODE || '').toLowerCase();
const RUN_BOT = SERVICE_MODE ? SERVICE_MODE === 'bot' : true;
const RUN_API = SERVICE_MODE ? SERVICE_MODE === 'api' : true;

if (SERVICE_MODE && !RUN_BOT && !RUN_API) {
    console.warn(
        `[main] SERVICE_MODE="${process.env.SERVICE_MODE}" no reconocido (valores válidos: "bot", "api"). ` +
        'No se iniciará ningún proceso.'
    );
}

process.on('unhandledRejection', reason => console.error('[process] unhandledRejection:', reason));
process.on('uncaughtException',  err    => console.error('[process] uncaughtException:',  err));

let client = null;

// ── Discord bot ──────────────────────────────────────────────────────────────

if (RUN_BOT) {
    const { Client, GatewayIntentBits, Events, Partials } = require('discord.js');
    const { joinVoice, handleVoiceStateUpdate, handleConnect } = require('./utils/voice');
    const config              = require('./config');
    const { ensurePanel }     = require('./panel');
    const { ensureCalcPanel }   = require('./calc');
    const { ensureGamepassPanel } = require('./gamepass');
    const { ensurePlusPanel } = require('./plus');
    const { handlePromocion, handlePromocionAutocomplete } = require('./handlers/promocionFlow');
    const ofertaPanel = require('./utils/ofertaPanel');
    const { handleRebaja, handleRebajaAutocomplete } = require('./handlers/rebajaFlow');
    const rebajaPanel = require('./utils/rebajaPanel');
    const { ensureGamepassJuegosPanel } = require('./gamepassJuegos');
    const { ensureReglasPanel }  = require('./reglas');
    const { ensureMetodosPanel, handleMetodosSelect, METODOS } = require('./metodos');
    const { ensureVerifPanel }   = require('./verif');
    const { ensureRolesPanel, EMOJI_ROLE_MAP, getRolesMsgId } = require('./roles');
    const { ensureSeguidoresPanel } = require('./seguidores');
    const { ensureCheckGroupPanel } = require('./checkGroup');
    const { ensureHeadlessPanel }   = require('./headless');
    const { ensureGroupStatusPanel } = require('./groupStatus');
    const { ensureAnuncioPanel }    = require('./anuncio');
    const { updateLeaderboardMessage } = require('./utils/robuxLeaderboardPanel');
    const { backfillFromOrderLog } = require('./utils/robuxLeaderboardBackfill');
    const tickets             = require('./utils/tickets');
    const alianzas            = require('./utils/alianzas');
    const { handleButton, clearTimers } = require('./handlers/buttons');
    const { handleModal }     = require('./handlers/modals');
    const { handleAcc, handleAccDispo, handleAccDispoAutocomplete } = require('./handlers/accounts');
    const { handleOutfit, handlePagos, handlePagoVerified, handleOffer, handleClose, handleHeadless, handleGroupActive, handleTopCompradores, handleCrypto, handleAvatar, handleCompras, handleRobuxGastados, handleMisCompras, handleInvitaciones, handleGActive, handleMsg, handleTicketActive, handlePromos, handleNotifier } = require('./handlers/commands');
    const invitesTracker      = require('./utils/invitesTracker');
    const ticketInactivo      = require('./utils/ticketInactivo');
    const robloxNotifier      = require('./utils/robloxNotifier');
    const { handleUserinfo }  = require('./handlers/userinfo');
    const logCanales          = require('./utils/logCanales');
    const registroMensajes    = require('./utils/registroMensajes');
    const transcripcion       = require('./utils/transcripcion');
    const suplantacion        = require('./utils/suplantacion');
    const proteccion          = require('./utils/proteccion');
    const { iniciarCaducidad } = require('./utils/reviewFlow');
    const cryptoPrecios       = require('./utils/cryptoPrecios');
    const {
        handleAddGroup, handleRegenerateToken, handleDeleteGroup, handleCheckGroup, handleGroups,
    } = require('./handlers/groupLicenses');
    const outfitApi           = require('./utils/outfitApi');
    const roblox              = require('./src/roblox/client');
    const { handleMessage }   = require('./handlers/messages');
    const { handleMessageDelete } = require('./handlers/messageDelete');
    const { handleAntiScam }  = require('./handlers/antiScam');
    const { handleBoost, handleBoostMessage } = require('./handlers/boost');
    const { handleSeguidoresSelect } = require('./handlers/seguidoresFlow');
    const { markInteraction } = require('./utils/spam');

    // ── Client ────────────────────────────────────────────────────────────────

    client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.GuildMembers,
            GatewayIntentBits.GuildMessageReactions,
            GatewayIntentBits.GuildVoiceStates,
            // Para enterarse de las invitaciones que se crean y se borran
            // (sistema de invitaciones, utils/invitesTracker.js).
            GatewayIntentBits.GuildInvites,
        ],
        partials: [Partials.Message, Partials.Channel, Partials.Reaction],
    });

    // ── Process-level safety net ──────────────────────────────────────────────

    client.on('error', err => console.error('[client] error:', err));

    // ── Ready ─────────────────────────────────────────────────────────────────

    client.once(Events.ClientReady, async () => {
        console.log(`[bot] Logged in as ${client.user.tag}`);

        const guild = client.guilds.cache.get(config.GUILD_ID);
        if (!guild) {
            console.warn('[bot] Guild not found — panel and ticket rebuild skipped.');
            return;
        }

        await tickets.rebuildFromGuild(guild).catch(err =>
            console.error('[bot] rebuildFromGuild failed:', err)
        );

        // Clear any stale global commands
        await client.application.commands.set([])
            .catch(err => console.error('[bot] global commands.set failed:', err));

        await guild.commands.set([
            {
                name: 'outfit',
                description: 'Muestra información y avatar de un usuario de Roblox',
                options: [{
                    name: 'user',
                    type: 3,
                    description: 'Nombre de usuario de Roblox (ej: sombrapapoi)',
                    required: true,
                }],
            },
            {
                name: 'pagos',
                description: 'Consulta los métodos de pago disponibles en 7x',
                options: [{
                    name: 'metodo',
                    type: 3,
                    description: 'Método de pago que deseas consultar',
                    required: true,
                    // Derivadas de METODOS, igual que los botones del panel:
                    // añadir un método de pago lo pone en los dos sitios solo.
                    choices: Object.entries(METODOS).map(([clave, m]) => ({
                        name:  m.label.slice(0, 100),
                        value: clave,
                    })),
                }],
            },
            {
                name: 'pagoverified',
                description: 'Envía el mensaje de pago verificado (solo owner)',
                options: [{
                    name: 'usuario',
                    type: 6,
                    description: 'Usuario a mencionar en el mensaje',
                    required: false,
                }],
            },
            {
                name: 'close',
                description: 'Inicia el cierre automático del ticket en 10 minutos (solo owner)',
            },
            {
                name: 'offer',
                description: 'Crea un cupón de descuento (solo owner)',
                options: [
                    { name: 'codigo',    type: 3, description: 'Código del cupón',                        required: true },
                    { name: 'descuento', type: 4, description: 'Porcentaje de descuento (1-99)',           required: true },
                    { name: 'usos',      type: 4, description: 'Cantidad máxima de usos',                 required: true },
                    { name: 'maxrobux',  type: 4, description: 'Máximo de Robux donde aplica (ej: 10000)', required: true  },
                    { name: 'rol',       type: 8, description: 'Rol a mencionar en el ticket de descuento',  required: false },
                ],
            },
            {
                name: 'connect',
                description: 'Conecta o desconecta el bot del canal de voz (solo owner)',
            },
            {
                name: 'topcompradores',
                description: 'Muestra el ranking de los mayores compradores de Robux',
            },

            // Los tres leen del mismo registro que el ranking de compradores.
            {
                name: 'compras',
                description: 'Muestra las compras totales hechas en 7x',
            },
            {
                name: 'robuxgastados',
                description: 'Muestra los Robux que se han comprado en 7x',
            },
            {
                name: 'miscompras',
                description: 'Tus compras y cuántas te faltan para tu próximo descuento',
            },
            {
                name: 'invitaciones',
                description: 'Las invitaciones de alguien: de la semana, de siempre y las que no cuentan',
                options: [{
                    name: 'usuario',
                    type: 6,
                    description: 'De quién (si no pones a nadie, las tuyas)',
                    required: false,
                }],
            },
            {
                name: 'avatar',
                description: 'Muestra el avatar de un usuario de Roblox con sus seguidores, amigos y seguidos',
                options: [{
                    name: 'usuario',
                    type: 3,
                    description: 'Nombre de usuario de Roblox (ej: sombrapapoi)',
                    required: true,
                }],
            },

            // Las monedas se DERIVAN de las que acepta el panel de pagos
            // (metodos.js, via utils/cryptoPrecios): anadir una cripto a los
            // pagos la pone aqui sola, y no se puede ofrecer una que no se cobre.
            {
                name: 'crypto',
                description: 'Convierte dinero a cripto al cambio de ahora mismo',
                options: [
                    {
                        name: 'cantidad',
                        type: 10,
                        description: 'Cuanto dinero quieres convertir (ej: 3579)',
                        required: true,
                        min_value: 0.01,
                        max_value: 10000000,
                    },
                    {
                        name: 'moneda',
                        type: 3,
                        description: 'A que cripto lo conviertes',
                        required: true,
                        choices: cryptoPrecios.MONEDAS.map(m => ({
                            name:  `${m.nombre} (${m.ticker})`.slice(0, 100),
                            value: m.ticker,
                        })),
                    },
                    {
                        name: 'divisa',
                        type: 3,
                        description: 'En que moneda esta esa cantidad (por defecto MXN)',
                        required: false,
                        choices: cryptoPrecios.DIVISAS.map(d => ({ name: d, value: d })),
                    },
                    {
                        name: 'visibilidad',
                        type: 3,
                        description: 'Quien ve el resultado (por defecto, solo tu)',
                        required: false,
                        choices: [
                            { name: 'Solo yo',  value: 'solo_yo' },
                            { name: 'Todos',    value: 'todos' },
                        ],
                    },
                ],
            },

            // Las opciones de comunidad se DERIVAN de config.CHECK_GROUPS, igual
            // que los botones del panel de Check Group's: añadir una comunidad
            // la pone en el desplegable sola, y no se puede quedar a medias.
            // El gate real es el chequeo de permisos dentro de handleGroupActive.
            {
                name: 'groupactive',
                description: 'Marca una comunidad como activa o caída para el envío de Robux (solo owner)',
                options: [
                    {
                        name: 'grupo',
                        type: 3,
                        description: 'Comunidad que quieres marcar',
                        required: true,
                        choices: Object.entries(config.CHECK_GROUPS).map(([clave, grupo]) => ({
                            name:  grupo.label.slice(0, 100),
                            value: clave,
                        })),
                    },
                    {
                        name: 'estado',
                        type: 3,
                        description: 'on = está enviando Robux · off = no está enviando',
                        required: true,
                        choices: [
                            { name: 'on',  value: 'on' },
                            { name: 'off', value: 'off' },
                        ],
                    },
                ],
            },

            // Las consultas de Check Group's, por comunidad. El gate real es el
            // chequeo de permisos dentro de handleGActive.
            {
                name: 'gactive',
                description: "Activa o desactiva las consultas de días de una comunidad en Check Group's (solo owner)",
                options: [
                    {
                        name: 'grupo',
                        type: 3,
                        description: 'Comunidad',
                        required: true,
                        choices: Object.entries(config.CHECK_GROUPS).map(([clave, grupo]) => ({
                            name:  grupo.label.slice(0, 100),
                            value: clave,
                        })),
                    },
                    {
                        name: 'estado',
                        type: 3,
                        description: 'on = se puede consultar · off = no disponible',
                        required: true,
                        choices: [
                            { name: 'on',  value: 'on' },
                            { name: 'off', value: 'off' },
                        ],
                    },
                ],
            },

            // Promociones con precio, límite por usuario y tiempo. El gate real
            // es el chequeo de permisos dentro de handlePromocion.
            {
                name: 'promocion',
                description: 'Crea y gestiona promociones de Robux (solo owner)',
                options: [
                    {
                        name: 'crear', type: 1, description: 'Crea una promoción (la ves antes de publicarla)',
                        options: [
                            { name: 'robux',    type: 4, description: 'Robux que recibe el cliente (ej: 3000)', required: true, min_value: 1, max_value: 1000000 },
                            { name: 'precio',   type: 4, description: 'Precio de la promoción en MXN (ej: 200)', required: true, min_value: 1, max_value: 1000000 },
                            { name: 'limite',   type: 4, description: 'Máximo de compras por usuario (ej: 3)',   required: true, min_value: 1, max_value: 100 },
                            { name: 'duracion', type: 3, description: 'Cuánto dura: 12h, 3d, 1d 12h, 1 semana',  required: true, max_length: 40 },
                            {
                                name: 'entrega', type: 3, description: 'Cómo se entregan los Robux', required: true,
                                choices: Object.entries(require('./utils/ofertas').ENTREGAS).map(([value, e]) => ({ name: e.label, value })),
                            },
                            { name: 'nombre',   type: 3,  description: 'Título (por defecto: Promoción especial)', required: false, max_length: 60 },
                            { name: 'stock',    type: 4,  description: 'Total de ventas entre todos (por defecto, sin tope)', required: false, min_value: 1, max_value: 100000 },
                            { name: 'canal',    type: 7,  description: 'Dónde se publica (por defecto, este canal)', required: false, channel_types: [0, 5] },
                            { name: 'mencion',  type: 8,  description: 'Rol al que mencionar (o @everyone)', required: false },
                            { name: 'imagen',   type: 11, description: 'Imagen o GIF de la promoción (máx. 8 MB)', required: false },
                        ],
                    },
                    { name: 'lista', type: 1, description: 'Promociones activas y últimas, con ventas e ingresos' },
                    {
                        name: 'extender', type: 1, description: 'Da más tiempo a una promoción activa',
                        options: [
                            { name: 'promocion', type: 3, description: 'Cuál',                       required: true, autocomplete: true },
                            { name: 'tiempo',    type: 3, description: 'Cuánto más: 12h, 1d, 2 días', required: true, max_length: 40 },
                        ],
                    },
                    ...[
                        ['gestionar', 'Panel de una promoción: estado, ventas y botones para pausarla, terminarla o quitarla'],
                        ['pausar',    'Detiene las compras de una promoción sin terminarla'],
                        ['reanudar',  'Vuelve a abrir las compras de una promoción en pausa'],
                        ['terminar',  'Termina una promoción antes de hora (su publicación queda como terminada)'],
                        ['quitar',    'Termina una promoción y borra su publicación del canal'],
                    ].map(([name, description]) => ({
                        name, type: 1, description,
                        options: [{ name: 'promocion', type: 3, description: 'Cuál', required: true, autocomplete: true }],
                    })),
                ],
            },

            // Rebajas por comunidad: un precio por 1,000 que solo vale
            // recibiendo desde UNA comunidad. Gate real: handleRebaja.
            {
                name: 'rebaja',
                description: 'Rebajas de precio solo para una comunidad (solo owner)',
                options: [
                    {
                        name: 'crear', type: 1, description: 'Crea una rebaja (la ves antes de publicarla)',
                        options: [
                            {
                                name: 'comunidad', type: 3, description: 'La comunidad desde la que se envía', required: true,
                                choices: Object.entries(require('./config').CHECK_GROUPS).map(([value, g]) => ({ name: g.label.slice(0, 100), value })),
                            },
                            { name: 'precio_1k', type: 4,  description: 'Precio en MXN por cada 1,000 Robux (ej: 110)', required: true, min_value: 1, max_value: 10000 },
                            { name: 'minimo',    type: 4,  description: 'Compra mínima en Robux (por defecto 500)', required: false, min_value: 100, max_value: 1000000 },
                            { name: 'maximo',    type: 4,  description: 'Compra máxima en Robux (por defecto 10,000)', required: false, min_value: 100, max_value: 1000000 },
                            { name: 'tope',      type: 4,  description: 'Robux totales a vender (ej: los fondos del grupo)', required: false, min_value: 100, max_value: 100000000 },
                            { name: 'nombre',    type: 3,  description: 'Título (por defecto: Rebaja en <comunidad>)', required: false, max_length: 60 },
                            { name: 'canal',     type: 7,  description: 'Dónde se publica (por defecto, este canal)', required: false, channel_types: [0, 5] },
                            { name: 'mencion',   type: 8,  description: 'Rol al que mencionar (o @everyone)', required: false },
                            { name: 'imagen',    type: 11, description: 'Imagen o GIF (máx. 8 MB)', required: false },
                        ],
                    },
                    { name: 'lista', type: 1, description: 'Rebajas activas y últimas, con Robux vendidos e ingresos' },
                    ...[
                        ['gestionar', 'Panel de una rebaja: estado, ventas y botones para pausarla, terminarla o quitarla'],
                        ['pausar',    'Detiene las compras de una rebaja sin terminarla'],
                        ['reanudar',  'Vuelve a abrir las compras de una rebaja en pausa'],
                        ['terminar',  'Termina una rebaja (su publicación queda como terminada)'],
                        ['quitar',    'Termina una rebaja y borra su publicación del canal'],
                    ].map(([name, description]) => ({
                        name, type: 1, description,
                        options: [{ name: 'rebaja', type: 3, description: 'Cuál', required: true, autocomplete: true }],
                    })),
                ],
            },

            // Promociones por MD: estado, o una prueba al propio owner.
            {
                name: 'promos',
                description: 'Promociones por MD: estado o prueba (solo owner)',
                options: [
                    {
                        name: 'accion',
                        type: 3,
                        description: 'Qué hacer',
                        required: true,
                        choices: [
                            { name: 'estado', value: 'estado' },
                            { name: 'prueba (te la manda a ti)', value: 'prueba' },
                        ],
                    },
                ],
            },
            // Un apartado del panel de tickets, con la razón que verá quien lo
            // intente abrir. El gate real es el chequeo dentro de
            // handleTicketActive.
            {
                name: 'ticketactive',
                description: 'Activa o desactiva un apartado del panel de tickets (solo owner)',
                options: [
                    {
                        name: 'apartado',
                        type: 3,
                        description: 'Apartado del panel',
                        required: true,
                        choices: require('./panel').OPCIONES.map(o => ({ name: o.label, value: o.id })),
                    },
                    {
                        name: 'estado',
                        type: 3,
                        description: 'on = se puede abrir · off = no disponible',
                        required: true,
                        choices: [
                            { name: 'on',  value: 'on' },
                            { name: 'off', value: 'off' },
                        ],
                    },
                    {
                        name: 'razon',
                        type: 3,
                        description: 'Por qué no se puede abrir (la verá quien lo intente)',
                        required: false,
                        max_length: 300,
                    },
                ],
            },

            // Ficha de un miembro. Cualquiera la puede usar, menos sobre los
            // owners (lo decide handleUserinfo).
            {
                name: 'userinfo',
                description: 'Ficha de un miembro: insignias, Nitro, boost, roles, compras y confianza',
                options: [
                    { name: 'usuario', type: 6, description: 'De quién (si no pones a nadie, la tuya)', required: false },
                ],
            },

            // Notificador del catálogo oficial de Roblox. El gate real es el
            // chequeo de permisos dentro de handleNotifier.
            {
                name: 'notifier',
                description: 'Notificador de items nuevos, Limiteds y ofertas de Roblox (solo owner)',
                options: [
                    {
                        name: 'canal', type: 1, description: 'Elige el canal de avisos y lo activa',
                        options: [{
                            name: 'canal', type: 7, description: 'Canal donde se publican los avisos',
                            required: true, channel_types: [0, 5],
                        }],
                    },
                    { name: 'on',     type: 1, description: 'Enciende los avisos' },
                    { name: 'off',    type: 1, description: 'Apaga los avisos' },
                    { name: 'estado', type: 1, description: 'Muestra cómo está configurado' },
                    { name: 'prueba', type: 1, description: 'Envía al canal el item oficial más reciente como prueba' },
                ],
            },

            // El bot escribe lo que pone el owner. El gate real es el chequeo
            // de permisos dentro de handleMsg.
            {
                name: 'msg',
                description: 'El bot envía el mensaje que escribas (solo owner)',
                options: [
                    {
                        name: 'mensaje',
                        type: 3,
                        description: 'Lo que dirá el bot. Usa \\n para un salto de línea',
                        required: false,
                        max_length: 2000,
                    },
                    {
                        name: 'canal',
                        type: 7,
                        description: 'Dónde enviarlo (por defecto, este canal)',
                        required: false,
                        channel_types: [0, 5, 10, 11, 12],
                    },
                    {
                        name: 'archivo',
                        type: 11,
                        description: 'Imagen o archivo para enviar con el mensaje',
                        required: false,
                    },
                ],
            },

            // El gate real es el chequeo de permisos dentro de handleHeadless,
            // igual que /offer: el registro del comando no decide permisos.
            {
                name: 'headless',
                description: 'Abre o cierra la venta del Headless Horseman (solo owner)',
                options: [
                    { name: 'on',  type: 1, description: 'Abre la venta: cualquiera puede abrir su ticket del Headless' },
                    { name: 'off', type: 1, description: 'Cierra la venta: nadie puede abrir tickets del Headless' },
                ],
            },

            // ── Licencias de grupos (outfit-api /admin/groups, solo owner) ──
            // El gate real es el chequeo de permisos dentro de cada handler
            // (handlers/groupLicenses.js), igual que /offer o /pagoverified:
            // el registro del comando no decide permisos.
            {
                name: 'addgroup',
                description: 'Agrega o reactiva la licencia de un grupo de Roblox (solo owner)',
                options: [
                    { name: 'group_id',     type: 3, description: 'ID del grupo de Roblox (ej: 35216530)',        required: true },
                    { name: 'discord_user', type: 6, description: 'Usuario de Discord enlazado a la licencia',    required: true },
                    { name: 'roblox_user',  type: 3, description: 'Usuario de Roblox del comprador',              required: true },
                ],
            },
            {
                name: 'regeneratetoken',
                description: 'Emite una credencial nueva para una licencia e invalida la anterior (solo owner)',
                options: [
                    { name: 'group_id',     type: 3, description: 'ID del grupo de Roblox',                                 required: true },
                    { name: 'discord_user', type: 6, description: 'Usuario de Discord enlazado (confirmación, no se cambia)', required: true },
                    { name: 'roblox_user',  type: 3, description: 'Usuario de Roblox enlazado (confirmación, no se cambia)',  required: true },
                ],
            },
            {
                name: 'deletegroup',
                description: 'Desactiva la licencia de un grupo de Roblox (solo owner)',
                options: [
                    { name: 'group_id', type: 3, description: 'ID del grupo de Roblox',            required: true },
                    { name: 'motivo',   type: 3, description: 'Motivo de la desactivación',        required: false },
                ],
            },
            {
                name: 'checkgroup',
                description: 'Consulta si un grupo de Roblox tiene licencia (solo owner)',
                options: [
                    { name: 'group_id', type: 3, description: 'ID del grupo de Roblox', required: true },
                ],
            },
            {
                name: 'groups',
                description: 'Lista todas las licencias de grupos (solo owner)',
            },
            {
                name: 'acc',
                description: 'Publica una ficha de cuenta en venta (solo owner)',
                options: [
                    { name: 'nombre',      type: 3,  description: 'Nombre para identificar esta cuenta', required: true, max_length: 100 },
                    { name: 'titulo',      type: 3,  description: 'Título de la publicación',             required: true, max_length: 256 },
                    { name: 'descripcion', type: 3,  description: 'Descripción de la cuenta',              required: true, max_length: 4000 },
                    { name: 'precio',      type: 10, description: 'Precio de venta',                       required: true, min_value: 0 },
                    { name: 'disponible',  type: 5,  description: '¿Está disponible para comprar?',       required: true },
                    { name: 'imagen1',     type: 11, description: 'Primera imagen (opcional)',             required: false },
                    { name: 'imagen2',     type: 11, description: 'Segunda imagen (opcional)',             required: false },
                    { name: 'video1',      type: 11, description: 'Primer video (opcional)',               required: false },
                    { name: 'video2',      type: 11, description: 'Segundo video (opcional)',               required: false },
                ],
            },
            {
                name: 'accdispo',
                description: 'Actualiza la disponibilidad de una cuenta (solo owner)',
                options: [
                    { name: 'nombre',     type: 3, description: 'Selecciona una cuenta disponible', required: true, autocomplete: true },
                    { name: 'disponible', type: 5, description: '¿Sigue disponible para comprar?',    required: true },
                ],
            },
        ]).catch(err => console.error('[bot] commands.set failed:', err));

        // Aviso temprano y explicito: sin estas variables los cuatro comandos
        // de licencias siguen respondiendo, pero solo para decir que el
        // sistema no esta configurado. Mejor verlo en el arranque que
        // descubrirlo al intentar dar de alta a un cliente.
        if (!outfitApi.isConfigured()) {
            console.warn(
                '[bot] OUTFIT_API_URL u OUTFIT_ADMIN_API_KEY no estan definidas — ' +
                '/addgroup, /deletegroup, /checkgroup y /groups no podran contactar con la API de licencias.'
            );
        }

        // Sin la key de Open Cloud, Check Group's NO puede funcionar: es la
        // unica fuente de la fecha de ingreso (createTime), y el sistema es
        // 100% automatico, asi que no hay ningun modo degradado al que caer.
        // Cada solicitud respondera con un error al usuario hasta que la
        // variable exista. Mejor verlo en el arranque que descubrirlo cuando un
        // cliente pulse el boton.
        if (!roblox.isOpenCloudConfigured()) {
            console.error(
                "[bot] FALTA ROBLOX_OPEN_CLOUD_KEY — Check Group's no puede consultar la fecha de ingreso " +
                '(createTime) en Roblox. Todas las solicitudes fallaran con un aviso al usuario hasta que ' +
                'se defina esa variable de entorno en Railway.'
            );
        }

        const sinConfigurar = Object.entries(config.CHECK_GROUPS)
            .filter(([, grupo]) => !grupo.groupId)
            .map(([clave, grupo]) => `${clave} ("${grupo.label}")`);
        if (sinConfigurar.length) {
            console.warn(
                `[bot] Check Group's: sin ID de Roblox en config.CHECK_GROUPS -> ${sinConfigurar.join(', ')}. ` +
                'Esos botones responderan que la comunidad no esta configurada en vez de consultar a Roblox.'
            );
        }

        await ensurePanel(client).catch(err =>
            console.error('[bot] ensurePanel failed:', err)
        );

        await ensureGamepassPanel(client).catch(err =>
            console.error('[bot] ensureGamepassPanel failed:', err)
        );

        await ensurePlusPanel(client).catch(err =>
            console.error('[bot] ensurePlusPanel failed:', err)
        );

        await ensureGamepassJuegosPanel(client).catch(err =>
            console.error('[bot] ensureGamepassJuegosPanel failed:', err)
        );

        await ensureCalcPanel(client).catch(err =>
            console.error('[bot] ensureCalcPanel failed:', err)
        );

        await ensureReglasPanel(client).catch(err =>
            console.error('[bot] ensureReglasPanel failed:', err)
        );

        await ensureMetodosPanel(client).catch(err =>
            console.error('[bot] ensureMetodosPanel failed:', err)
        );

        await ensureVerifPanel(client).catch(err =>
            console.error('[bot] ensureVerifPanel failed:', err)
        );

        await ensureRolesPanel(client).catch(err =>
            console.error('[bot] ensureRolesPanel failed:', err)
        );

        await ensureSeguidoresPanel(client).catch(err =>
            console.error('[bot] ensureSeguidoresPanel failed:', err)
        );

        await ensureCheckGroupPanel(client).catch(err =>
            console.error('[bot] ensureCheckGroupPanel failed:', err)
        );

        await ensureHeadlessPanel(client).catch(err =>
            console.error('[bot] ensureHeadlessPanel failed:', err)
        );

        await ensureGroupStatusPanel(client).catch(err =>
            console.error('[bot] ensureGroupStatusPanel failed:', err)
        );

        await ensureAnuncioPanel(client).catch(err =>
            console.error('[bot] ensureAnuncioPanel failed:', err)
        );

        await backfillFromOrderLog(client).catch(err =>
            console.error('[bot] backfillFromOrderLog failed:', err)
        );

        // Las valoraciones que pasan su plazo se cierran solas. Se revisa al
        // arrancar y cada pocos minutos, a partir de la fecha guardada: un
        // temporizador de 12 horas no sobreviviría a los reinicios.
        iniciarCaducidad(client);

        // Sistema de invitaciones: caché de invitaciones, salidas de mientras
        // estuvo apagado, cierre de semana si tocaba y el leaderboard al final.
        await invitesTracker.iniciar(client).catch(err =>
            console.error('[bot] invitesTracker.iniciar failed:', err)
        );

        // Tickets de compra sin pago ni mensajes: aviso con barra y cierre.
        ticketInactivo.iniciar(client);

        // Tipo de cambio MXN→USD para los precios en dólares.
        require('./utils/divisas').iniciar();

        // Promociones con límite y tiempo: cierra las vencidas y pone al día las tarjetas.
        ofertaPanel.iniciar(client);
        // Rebajas por comunidad: suelta lo apartado en tickets borrados y pone al día las tarjetas.
        rebajaPanel.iniciar(client);

        // Promociones por MD: resumen tras comprar y recordatorio sin comprar.
        require('./utils/promociones').iniciar(client);

        // Items nuevos, Limiteds y ofertas del catálogo oficial de Roblox.
        robloxNotifier.iniciar(client);

        // Registros privados (mensajes, transcripciones, seguridad): crea la
        // categoría y los canales si faltan, apunta el estado del registro de
        // auditoría y revisa el servidor buscando suplantaciones.
        const logs = await logCanales.asegurarTodos(guild).catch(err => {
            console.error('[bot] logCanales.asegurarTodos failed:', err.message);
            return null;
        });
        // Un canal de registro borrado con el bot apagado: se rellena desde la copia.
        proteccion.alArrancar(guild, logs?.creados).catch(err =>
            console.error('[bot] proteccion.alArrancar failed:', err.message));
        registroMensajes.iniciar(guild).catch(() => {});
        suplantacion.iniciar(client).catch(err =>
            console.error('[bot] suplantacion.iniciar failed:', err.message));

        await updateLeaderboardMessage(client).catch(err =>
            console.error('[bot] updateLeaderboardMessage failed:', err)
        );

        joinVoice(guild);
    });

    // ── Sólo 7x ───────────────────────────────────────────────────────────────
    // El bot está (o puede estar) en otros servidores. NADA de lo que pase en
    // ellos llega a ninguna función: cada evento de servidor pasa por este
    // filtro, que lo descarta si no es de config.GUILD_ID. Así se cortó de raíz
    // lo de ACxQW (registros creados allí, anti-nuke actuando allí) y lo que
    // las funciones antiguas hacían con eventos de otros servidores (auto-rol,
    // invitaciones, boosts...). Los MD no son de ningún servidor y no pasan por
    // aquí: las interacciones de MD (reseñas, compras) siguen funcionando.
    const es7x = guildId => guildId === config.GUILD_ID;
    function on7x(evento, servidorDe, handler) {
        client.on(evento, (...args) => {
            let id = null;
            try { id = servidorDe(...args); } catch { /* sin servidor */ }
            if (!es7x(id)) return;
            return handler(...args);
        });
    }

    // Si alguien mete el bot en otro servidor, se avisa a los owners en el
    // registro de seguridad de 7x. No hace nada allí (ver arriba).
    client.on(Events.GuildCreate, g => {
        if (es7x(g.id)) return;
        console.warn(`[bot] Añadido a otro servidor: ${g.name} (${g.id}). No funcionará allí.`);
        const principal = client.guilds.cache.get(config.GUILD_ID);
        if (!principal) return;
        const { EmbedBuilder } = require('discord.js');
        logCanales.enviar(principal, 'seguridad', {
            content: config.ADMIN_IDS.map(id => `<@${id}>`).join(' '),
            embeds: [new EmbedBuilder()
                .setColor(0xF59E0B)
                .setTitle('El bot fue añadido a otro servidor')
                .setDescription(`**${g.name}** (\`${g.id}\`) · ${g.memberCount ?? '?'} miembros\nEl bot no hará nada allí: sólo funciona en 7x.`)
                .setTimestamp()],
            allowedMentions: { users: config.ADMIN_IDS },
        }).catch(() => {});
    });

    // ── Interactions ──────────────────────────────────────────────────────────

    client.on(Events.InteractionCreate, async interaction => {
        if (!markInteraction(interaction.id)) return;
        if (interaction.replied || interaction.deferred) return;
        // De otro servidor: no se ejecuta nada. Sin servidor (MD): sí.
        if (interaction.guildId && !es7x(interaction.guildId)) {
            if (interaction.isRepliable?.()) {
                await interaction.reply({ content: 'Este bot sólo funciona en 7x Community.', flags: 64 }).catch(() => {});
            }
            return;
        }

        try {
            if      (interaction.isAutocomplete() && interaction.commandName === 'accdispo') await handleAccDispoAutocomplete(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'outfit') await handleOutfit(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'pagos')          await handlePagos(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'pagoverified') await handlePagoVerified(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'close')        await handleClose(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'offer')        await handleOffer(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'connect')      await handleConnect(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'topcompradores') await handleTopCompradores(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'crypto')       await handleCrypto(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'avatar')       await handleAvatar(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'compras')      await handleCompras(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'robuxgastados') await handleRobuxGastados(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'miscompras')   await handleMisCompras(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'invitaciones') await handleInvitaciones(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'headless')      await handleHeadless(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'groupactive')   await handleGroupActive(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'gactive')       await handleGActive(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'msg')           await handleMsg(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'ticketactive')  await handleTicketActive(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'promos')        await handlePromos(interaction);
            else if (interaction.isAutocomplete() && interaction.commandName === 'promocion')         await handlePromocionAutocomplete(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'promocion')     await handlePromocion(interaction);
            else if (interaction.isAutocomplete() && interaction.commandName === 'rebaja')            await handleRebajaAutocomplete(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'rebaja')        await handleRebaja(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'notifier')      await handleNotifier(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'userinfo')      await handleUserinfo(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'addgroup')      await handleAddGroup(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'regeneratetoken') await handleRegenerateToken(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'deletegroup')   await handleDeleteGroup(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'checkgroup')    await handleCheckGroup(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'groups')        await handleGroups(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'acc')           await handleAcc(interaction);
            else if (interaction.isChatInputCommand() && interaction.commandName === 'accdispo')      await handleAccDispo(interaction);
            else if (interaction.isButton())           await handleButton(interaction);
            else if (interaction.isModalSubmit())      await handleModal(interaction);
            else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('seg_')) await handleSeguidoresSelect(interaction);
            else if (interaction.isStringSelectMenu()) await handleMetodosSelect(interaction);
        } catch (err) {
            console.error('[interaction] top-level error:', err);
        }
    });

    // ── Messages ──────────────────────────────────────────────────────────────

    on7x(Events.MessageCreate, m => m.guildId, async message => {
        try {
            // El mensaje de sistema con el que Discord anuncia un boost. Va
            // ANTES del resto porque no es un mensaje de nadie hablando: no
            // tiene contenido, no es de un ticket y no le toca ninguna de las
            // reglas de abajo. Es el segundo detector de boosts, el que
            // funciona aunque el miembro no esté en caché (ver handlers/boost.js).
            await handleBoostMessage(message);

            // Si alguien más escribe en el canal de invitaciones, el
            // leaderboard baja al final.
            invitesTracker.alMensaje(message);

            // Si el cliente escribe en su ticket, su contador de inactividad
            // se detiene.
            await ticketInactivo.alMensaje(message).catch(err =>
                console.warn('[ticketInactivo] alMensaje:', err.message));

            if (config.FEATURES.ANTI_SCAM && await handleAntiScam(message)) return;
            await handleMessage(message);
        } catch (err) { console.error('[message] error:', err); }
    });

    on7x(Events.MessageDelete, m => m.guildId, async message => {
        // El registro privado va aparte y sin esperar: su consulta al registro
        // de auditoría no puede retrasar el aviso público.
        registroMensajes.alBorrar(message);
        // Un registro borrado (en los canales de registro) se vuelve a publicar.
        proteccion.alBorrarMensaje(message);
        try { await handleMessageDelete(message); }
        catch (err) { console.error('[messageDelete] error:', err); }
    });

    on7x(Events.MessageUpdate, (a, b) => b?.guildId ?? a?.guildId, (viejo, nuevo) => { registroMensajes.alEditar(viejo, nuevo); });
    on7x(Events.MessageBulkDelete, (msgs, canal) => canal?.guildId, (mensajes, canal) => {
        registroMensajes.alBorradoMasivo(mensajes, canal);
        proteccion.alBorradoMasivo(mensajes, canal);
    });

    // ── Reaction roles ────────────────────────────────────────────────────────

    on7x(Events.MessageReactionAdd, r => r.message?.guildId, async (reaction, user) => {
        try {
            if (user.bot) return;
            if (reaction.message.id !== getRolesMsgId()) return;

            if (reaction.partial) await reaction.fetch();
            if (user.partial)     await user.fetch();

            const roleId = EMOJI_ROLE_MAP[reaction.emoji.id];
            if (!roleId) return;

            const guild  = reaction.message.guild;
            const member = await guild.members.fetch(user.id);
            await member.roles.add(roleId);
        } catch (err) {
            console.error('[reaction:add] error:', err.message);
        }
    });

    on7x(Events.MessageReactionRemove, r => r.message?.guildId, async (reaction, user) => {
        try {
            if (user.bot) return;
            if (reaction.message.id !== getRolesMsgId()) return;

            if (reaction.partial) await reaction.fetch();
            if (user.partial)     await user.fetch();

            const roleId = EMOJI_ROLE_MAP[reaction.emoji.id];
            if (!roleId) return;

            const guild  = reaction.message.guild;
            const member = await guild.members.fetch(user.id);
            await member.roles.remove(roleId);
        } catch (err) {
            console.error('[reaction:remove] error:', err.message);
        }
    });

    // ── Voice channel persistence ─────────────────────────────────────────────

    on7x(Events.VoiceStateUpdate, (a, b) => (b?.guild ?? a?.guild)?.id, (oldState, newState) => {
        handleVoiceStateUpdate(oldState, newState, client);
    });

    // ── Mejoras del servidor (boosts) ─────────────────────────────────────────
    // El evento llega para CUALQUIER cambio en un miembro (un rol, un apodo, un
    // timeout); handleBoost es quien decide si ese cambio concreto es un boost
    // que empieza.

    on7x(Events.GuildMemberUpdate, (a, b) => b?.guild?.id, async (oldMember, newMember) => {
        try { await handleBoost(oldMember, newMember); }
        catch (err) { console.error('[boost] error:', err); }
        suplantacion.alActualizarMiembro(oldMember, newMember).catch(err => console.error('[suplantacion] update:', err.message));
    });

    client.on(Events.UserUpdate, (viejo, nuevo) => {
        suplantacion.alActualizarUsuario(viejo, nuevo).catch(err => console.error('[suplantacion] userUpdate:', err.message));
    });

    // ── Member auto-role ──────────────────────────────────────────────────────

    on7x(Events.GuildMemberAdd, m => m.guild?.id, async member => {
        try {
            const role = member.guild.roles.cache.get(config.ROLES.AUTO_ASSIGN);
            if (role) await member.roles.add(role);
        } catch (err) {
            console.error('[member] role add failed:', err.message);
        }

        invitesTracker.alEntrar(member).catch(err => console.error('[invitaciones] alEntrar:', err));
        suplantacion.revisar(member, 'Entrada al servidor');
    });

    // ── Sistema de invitaciones ───────────────────────────────────────────────

    on7x(Events.GuildMemberRemove, m => m.guild?.id, member => {
        invitesTracker.alSalir(member).catch(err => console.error('[invitaciones] alSalir:', err));
    });
    on7x(Events.InviteCreate, i => i.guild?.id, invite => invitesTracker.alCrearInvitacion(invite));
    on7x(Events.InviteDelete, i => i.guild?.id, invite => invitesTracker.alBorrarInvitacion(invite));

    // ── Channel delete → cleanup ──────────────────────────────────────────────

    on7x(Events.ChannelDelete, c => c.guildId, channel => {
        // Ticket borrado a mano: transcripción parcial con lo que hay en memoria.
        transcripcion.alBorrarCanal(channel);
        // Canal o categoría de registros borrados: se recrean y se restauran.
        // Y el anti-nuke cuenta el borrado.
        proteccion.alBorrarCanal(channel);
        const ownerId = tickets.getOwner(channel.id);
        tickets.cleanup(channel.id, ownerId);
        clearTimers(channel.id);
        // Lo rellenado de un ticket de alianza se va con el canal: sin esto,
        // alianzas.json crecería para siempre con tickets que ya no existen.
        alianzas.borrar(channel.id);
        // Ticket de promoción cerrado sin pagar: su plaza vuelve a estar libre.
        try { ofertaPanel.alBorrarCanal(client, channel.id); }
        catch (err) { console.error('[promocion] alBorrarCanal:', err.message); }
        try { rebajaPanel.alBorrarCanal(client, channel.id); }
        catch (err) { console.error('[rebaja] alBorrarCanal:', err.message); }
    });

    // ── Login ─────────────────────────────────────────────────────────────────

    client.login(process.env.TOKEN).catch(err => {
        console.error('[bot] Login failed:', err);
        process.exit(1);
    });
}

// ── API Server ────────────────────────────────────────────────────────────────

if (RUN_API) {
    const { startServer } = require('./src/api/server');
    startServer(client);
}
