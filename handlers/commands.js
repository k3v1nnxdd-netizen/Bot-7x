'use strict';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { safeDeferReply, safeReply, safeEditReply, safeFollowUp } = require('../utils/safe');
const roblox = require('../src/roblox/client');
const config = require('../config');
const { esAdminDeInteraccion } = require('../utils/permisos');
const { createCoupon, getCoupon, setMessageRef } = require('../utils/coupons');
const { buildRefRow, sendPurchaseDM } = require('../utils/purchaseDm');
const tickets = require('../utils/tickets');
const { requestReview } = require('../utils/reviewFlow');
const { sendOrderCompletionSummary } = require('../utils/orderNotify');
const { buildLeaderboardEmbed } = require('../utils/robuxLeaderboardPanel');
const headlessSale = require('../utils/headlessSale');
const { ensureHeadlessPanel } = require('../headless');
const groupActive = require('../utils/groupActive');
const { ensureGroupStatusPanel } = require('../groupStatus');
const { buildDetallePayload, COPY_ID } = require('../metodos');
const cripto = require('../utils/cryptoPrecios');
const fidelidad = require('../utils/fidelidad');
const v2 = require('../utils/panelV2');
const invitaciones = require('../utils/invitaciones');
const consultasGrupo = require('../utils/consultasGrupo');
const apartados = require('../utils/apartadosTicket');
const { ensurePanel, OPCIONES: PANEL_OPCIONES } = require('../panel');

async function handleOutfit(interaction) {
    if (interaction.channelId !== config.CHANNELS.OUTFIT) {
        return safeReply(interaction, {
            content: `❌ Este comando solo puede usarse en <#${config.CHANNELS.OUTFIT}>.`,
            ephemeral: true,
        });
    }

    const ok = await safeDeferReply(interaction);
    if (!ok) return;

    const username = (interaction.options.getString('user') ?? '').trim();
    if (!username) {
        return safeEditReply(interaction, { content: '❌ Debes ingresar un nombre de usuario de Roblox.' });
    }

    try {
        const user = await roblox.getUserByUsername(username);
        const uid  = user.id;

        // All API calls in parallel; failures are tolerated
        const [profile, followers, friends, avatarUrl, headshotUrl] = await Promise.allSettled([
            roblox.getUserProfile(uid),
            roblox.getFollowerCount(uid),
            roblox.getFriendCount(uid),
            roblox.getAvatarImage(uid),
            roblox.getHeadshot(uid),
        ]).then(r => r.map(x => x.status === 'fulfilled' ? x.value : null));

        const created = profile?.created
            ? new Date(profile.created).toLocaleDateString('es-ES', { year: 'numeric', month: 'short', day: 'numeric' })
            : 'Desconocida';
        const bio = (profile?.description ?? '').trim() || 'Sin descripción';

        const embed = new EmbedBuilder()
            .setColor(0x0b1220)
            .setTitle(`${user.name} • ${user.displayName || user.name}`)
            .setURL(`https://www.roblox.com/users/${uid}/profile`)
            .setThumbnail(headshotUrl ?? undefined)
            .setImage(avatarUrl ?? undefined)
            .addFields(
                { name: 'Nombre',       value: user.name,                                           inline: true },
                { name: 'Display Name', value: user.displayName || '—',                             inline: true },
                { name: 'User ID',      value: String(uid),                                         inline: true },
                { name: 'Followers',    value: followers != null ? followers.toLocaleString() : 'N/A', inline: true },
                { name: 'Friends',      value: friends   != null ? friends.toLocaleString()   : 'N/A', inline: true },
                { name: 'Creado',       value: created,                                             inline: true },
                { name: 'Descripción',  value: bio.substring(0, 1024),                              inline: false }
            )
            .setFooter({ text: '7x Community • Roblox Profile' })
            .setTimestamp();

        await safeEditReply(interaction, { embeds: [embed] });
    } catch (err) {
        const status = err?.response?.status;
        console.error('[outfit] Error:', status, err?.message);
        const msg =
            (status === 404 || err?.message === 'not_found')
                ? '❌ Usuario no encontrado. Verifica el nombre e intenta de nuevo.'
            : status === 429
                ? '⏱️ Roblox está limitando las peticiones. Espera unos segundos e intenta de nuevo.'
                : '❌ No pude obtener la información. Verifica el nombre e intenta de nuevo.';
        await interaction.deleteReply().catch(() => {});
        await safeFollowUp(interaction, { content: msg, ephemeral: true });
    }
}

async function handlePagoVerified(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const mentionUser = interaction.options.getUser('usuario');

    // Sin diferir: es una tarjeta de Components V2 y ese flag hay que ponerlo
    // al CREAR el mensaje — un editReply sobre una respuesta ya diferida no
    // puede añadirlo. El contenido no espera a nada, así que diferir no
    // aportaba nada.
    const ok = await safeReply(interaction, v2.tarjetaPayload({
            color: 0x2B2D31,
            mencion: mentionUser ? `<@${mentionUser.id}>` : null,
            texto:
                '## <:truepurple:1501214679400190086> Pago Verificado — 7x Community\n\n' +
                '¡Gracias por tu compra con **7x Community**!\n\n' +
                '<:point:1501212595464700104> Ya sea que hayas adquirido **Robux** u otro tipo de producto, esperamos que lo disfrutes al máximo.\n\n' +
                '<:point:1501212595464700104> Si adquiriste Robux y aún no aparecen en tu balance, no te preocupes. Roblox puede colocarlos en estado **Pendiente** por motivos de seguridad.\n\n' +
                '<:alert:1501220021035204658> Normalmente se acreditan en **5 a 10 minutos**, aunque en casos poco comunes puede tomar hasta **6-7 días**. Como máximo, Roblox los libera dentro de **10 días**.\n\n' +
                '<:point:1501212595464700104> Puedes revisar el estado de tus transacciones aquí: [Ver Robux pendientes](<https://www.roblox.com/transactions>)\n\n' +
                '<:truepurple:1501214679400190086> ¡Gracias por confiar en nosotros y esperamos verte pronto!',
            pie: '7x Community • Compra verificada',
            filas: [buildRefRow()],
    }));
    if (!ok) return;

    if (mentionUser) {
        await sendPurchaseDM(interaction.client, mentionUser.id);
    }

    // ── Review request (ticket-scoped, so we need a buyer + an actual ticket) ──
    // No-op if onConfirmarPago already requested one for this ticket — requestReview is idempotent.
    const buyerId  = mentionUser?.id ?? tickets.getOwner(interaction.channel);
    const isTicket = interaction.channel?.parentId === config.CATEGORIES.TICKETS;

    if (isTicket && buyerId) {
        await requestReview(interaction.client, interaction.channel, interaction.channelId, buyerId);
        await sendOrderCompletionSummary(interaction.client, interaction.channel, buyerId);
    }
}

// Enseña el detalle de un método de pago. El contenido es EXACTAMENTE el mismo
// que sale al pulsar su botón en el panel: sale de buildDetallePayload, así que
// no hay dos versiones de una cuenta bancaria que puedan desincronizarse.
//
// La respuesta es pública a propósito, al revés que el botón: este comando lo
// usa el staff dentro de un ticket para enseñarle los datos al cliente, y un
// efímero sólo lo vería quien escribió el comando.
// Responde DIRECTAMENTE, sin diferir: el bloque de métodos de pago es un
// contenedor de Components V2, y ese flag hay que ponerlo al crear el mensaje —
// un editReply sobre una respuesta ya diferida no puede añadirlo. Como el
// contenido se construye sin esperar a nada, diferir no aportaba nada.
async function handlePagos(interaction) {
    const metodo = interaction.options.getString('metodo');
    const payload = buildDetallePayload(metodo, tickets.getTicketData(interaction.channel)?.pedido?.robloxName ?? null);

    if (!payload) {
        return safeReply(interaction, { content: '❌ Ese método de pago ya no está disponible.', ephemeral: true });
    }
    return safeReply(interaction, payload);
}

function buildCouponEmbed(codigo, coupon) {
    const remaining = coupon.maxUses - coupon.uses;
    const fields = [
        { name: '<:sale:1501212817502502913> Código', value: `\`${codigo.toUpperCase()}\``,               inline: true },
        { name: 'Descuento',                          value: `${coupon.discount}%`,                       inline: true },
        { name: 'Máx. Robux',                         value: `${coupon.maxRobux.toLocaleString()} Robux`, inline: true },
        { name: 'Usos máximos',                       value: `${coupon.maxUses}`,                         inline: true },
        { name: 'Usos restantes',                     value: `${remaining}`,                              inline: true },
        { name: 'Creado por',                         value: `<@${coupon.creatorId}>`,                    inline: true },
    ];
    if (coupon.roleId) {
        fields.push({ name: 'Rol', value: `<@&${coupon.roleId}>`, inline: true });
    }
    return new EmbedBuilder()
        .setColor(0x5b5b5b)
        .setTitle('7x - Cupón')
        .addFields(...fields)
        .setFooter({ text: '7x Community • Sistema de cupones' })
        .setTimestamp();
}

function buildCouponRow() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setLabel('canjear')
            .setEmoji({ id: '1182888883344642180', name: 'rro', animated: true })
            .setStyle(ButtonStyle.Link)
            .setURL('https://discord.com/channels/1162602588328435802/1442456304420524146'),
    );
}

async function refreshCouponEmbed(client, code) {
    const coupon = getCoupon(code);
    if (!coupon?.messageRef) return;
    try {
        const ch  = await client.channels.fetch(coupon.messageRef.channelId);
        const msg = await ch.messages.fetch(coupon.messageRef.messageId);
        await msg.edit({ embeds: [buildCouponEmbed(code, coupon)], components: [buildCouponRow()] });
    } catch (err) {
        console.warn('[offer] Could not refresh coupon embed:', err.message);
    }
}

async function handleOffer(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const ok = await safeDeferReply(interaction); // público
    if (!ok) return;

    const codigo    = interaction.options.getString('codigo').trim().toUpperCase();
    const descuento = interaction.options.getInteger('descuento');
    const usos      = interaction.options.getInteger('usos');
    const maxRobux  = interaction.options.getInteger('maxrobux');
    const roleId    = interaction.options.getRole('rol')?.id ?? null;

    if (descuento < 1 || descuento > 99) {
        return safeEditReply(interaction, { content: '❌ El porcentaje debe estar entre 1 y 99.' });
    }
    if (usos < 1) {
        return safeEditReply(interaction, { content: '❌ La cantidad de usos debe ser al menos 1.' });
    }

    createCoupon(codigo, descuento, usos, maxRobux, interaction.user.id, roleId);
    const coupon = getCoupon(codigo);

    await safeEditReply(interaction, { embeds: [buildCouponEmbed(codigo, coupon)], components: [buildCouponRow()] });

    // Store message reference so it can be edited on each coupon use
    try {
        const msg = await interaction.fetchReply();
        setMessageRef(codigo, msg.channelId, msg.id);
    } catch (err) {
        console.warn('[offer] Could not store message ref:', err.message);
    }
}

async function handleClose(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const channel = interaction.channel;
    if (channel?.parentId !== config.CATEGORIES.TICKETS) {
        return safeReply(interaction, { content: '❌ Este comando solo puede usarse dentro de un ticket.', ephemeral: true });
    }

    const ok = await safeDeferReply(interaction, { ephemeral: true });
    if (!ok) return;
    await safeEditReply(interaction, { content: '🔒 Cierre automático iniciado. El ticket se eliminará en 10 minutos.' });

    const { startAutoClose } = require('./buttons');
    await startAutoClose(channel, { cerradoPor: interaction.user, motivo: 'Cierre con /close (automático a los 10 minutos)' });
}

// ── /headless on|off ──────────────────────────────────────────────────────────
// Abre o cierra la venta del Headless. Sólo el owner, igual que /offer o
// /pagoverified: el gate real es este chequeo, no el registro del comando.
//
// Además de mover el interruptor, repinta el panel para que la línea de estado
// diga la verdad sin esperar a un reinicio. Si el repintado falla (canal
// borrado, permisos), el estado YA está guardado: se avisa en la respuesta en
// vez de dejar creer que no se aplicó nada.

async function handleHeadless(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const ok = await safeDeferReply(interaction, { ephemeral: true });
    if (!ok) return;

    const abrir = interaction.options.getSubcommand() === 'on';
    const { changed } = headlessSale.setOpen(abrir, interaction.user.id);

    // ensureHeadlessPanel devuelve el mensaje del panel, o null si no llegó a
    // tocarlo (canal sin configurar o inaccesible). Las dos cosas cuentan como
    // "no se repintó": no se le dice al owner que el panel está al día si no lo
    // está.
    let panelMsg = null;
    try {
        panelMsg = await ensureHeadlessPanel(interaction.client);
    } catch (err) {
        console.error('[headless] No se pudo repintar el panel tras el cambio de estado:', err);
    }
    const panelOk = Boolean(panelMsg);

    const estado = abrir
        ? '<a:add:1540603311890104321> **Venta ABIERTA** — cualquiera puede abrir su ticket del Headless.'
        : '<a:remove:1540604743234228364> **Venta CERRADA** — nadie puede abrir tickets del Headless.';

    const nota = changed ? '' : '\n-# Ya estaba así: no ha cambiado nada.';
    const aviso = panelOk
        ? `\n-# Panel actualizado en <#${config.CHANNELS.HEADLESS}>.`
        : `\n<:alert:1501220021035204658> El estado se guardó, pero no se pudo actualizar el panel de <#${config.CHANNELS.HEADLESS}>. Revisa la consola.`;

    await safeEditReply(interaction, { content: `${estado}${nota}${aviso}` });
}

// ── /groupactive <grupo> <estado> ─────────────────────────────────────────────
// Marca una comunidad como activa o caída y repinta el panel de estado. Sólo el
// owner, igual que /offer o /headless: el gate real es este chequeo, no el
// registro del comando.

async function handleGroupActive(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const ok = await safeDeferReply(interaction, { ephemeral: true });
    if (!ok) return;

    const clave  = interaction.options.getString('grupo');
    const activa = interaction.options.getString('estado') === 'on';

    const resultado = groupActive.setActive(clave, activa, interaction.user.id);
    if (!resultado.ok) {
        // Sólo se llega aquí con una opción manipulada o con un grupo retirado
        // de config entre que Discord cacheó el comando y llegó la ejecución.
        return safeEditReply(interaction, { content: '❌ Esa comunidad no existe en la configuración del bot.' });
    }

    // Igual que /headless: el panel devuelve el mensaje, o null si no llegó a
    // tocarlo. No se le dice al owner que el panel está al día si no lo está.
    let panelMsg = null;
    try {
        panelMsg = await ensureGroupStatusPanel(interaction.client);
    } catch (err) {
        console.error('[groupStatus] No se pudo repintar el panel tras el cambio:', err);
    }

    const label  = config.CHECK_GROUPS[clave].label;
    const estado = activa
        ? `<:working:1547108520669741157> **${label}** está ahora **ACTIVA** — se anuncia que envía Robux.`
        : `<:down:1547141212530679899> **${label}** está ahora **CAÍDA** — se anuncia que no envía Robux.`;

    const nota  = resultado.changed ? '' : '\n-# Ya estaba así: no ha cambiado nada.';
    const aviso = panelMsg
        ? `\n-# Panel actualizado en <#${config.CHANNELS.GROUP_STATUS}>.`
        : `\n<:alert:1501220021035204658> El estado se guardó, pero no se pudo actualizar el panel de <#${config.CHANNELS.GROUP_STATUS}>. Revisa la consola.`;

    await safeEditReply(interaction, { content: `${estado}${nota}${aviso}` });
}

async function handleTopCompradores(interaction) {
    const ok = await safeDeferReply(interaction);
    if (!ok) return;

    await safeEditReply(interaction, { embeds: [buildLeaderboardEmbed()] });
}

// ── /crypto ───────────────────────────────────────────────────────────────────
// Cuánta cripto son X pesos (o dólares) al cambio de ahora, con las MISMAS
// monedas que acepta el panel de pagos.
//
// NO difiere, y es deliberado: la tarjeta va en Components V2 y ese flag no se
// puede añadir al editar una respuesta ya diferida, así que hay que contestar
// dentro de los 3 s de Discord. Por eso la consulta de precios lleva un tope de
// 2,5 s y una caché de 60 s (ver utils/cryptoPrecios.js).

const CRYPTO_E = {
    cripto: '<:cripto:1552521783406497822>',
    point:  '<:point:1501212595464700104>',
    alert:  '<:alert:1501220021035204658>',
    copiar: { id: '1527509149758259371', name: 'copiar' },
};

function buildCryptoRow(ticker) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(COPY_ID(ticker.toLowerCase()))
            .setLabel(ticker)
            .setEmoji(CRYPTO_E.copiar)
            .setStyle(ButtonStyle.Secondary)
    );
}

function buildCryptoTexto({ moneda, cantidad, divisa, precioUnidad, monto, edadMs, rancio }) {
    const lineas = [
        `## ${CRYPTO_E.cripto} ${cripto.formatearDinero(cantidad, divisa)} EN ${moneda.ticker}`,
        '',
        `# ${cripto.formatearCripto(monto)} ${moneda.ticker}`,
        `-# ${moneda.nombre} · red ${moneda.red}`,
        '',
        `${CRYPTO_E.point} 1 ${moneda.ticker} = **${cripto.formatearDinero(precioUnidad, divisa)}**`,
        `${CRYPTO_E.point} Dirección de 7x: \`${moneda.direccion}\``,
        '',
    ];

    // Un precio viejo NUNCA se presenta como actual: si la API no contestó y se
    // está tirando de la última consulta buena, se dice de cuándo es.
    lineas.push(rancio
        ? `-# ${CRYPTO_E.alert} No se pudo consultar el precio ahora mismo: este es el de hace ${minutos(edadMs)}.`
        : `-# Precio de CoinGecko, de hace ${segundos(edadMs)}.`);

    lineas.push('-# El cambio se mueve a cada momento. Confirma el importe antes de enviar.');

    return lineas.join('\n');
}

function segundos(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 5 ? 'unos segundos' : `${s} s`;
}

function minutos(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    return m === 1 ? 'un minuto' : `${m} minutos`;
}

async function handleCrypto(interaction) {
    const cantidad = interaction.options.getNumber('cantidad');
    const ticker   = interaction.options.getString('moneda');
    const divisa   = interaction.options.getString('divisa') ?? 'MXN';
    const publico  = interaction.options.getString('visibilidad') === 'todos';

    const moneda = cripto.MONEDAS.find(m => m.ticker === ticker);
    if (!moneda) {
        return safeReply(interaction, { content: '❌ Esa moneda ya no está disponible.', ephemeral: true });
    }

    // La opción ya viene acotada por Discord (min/max), pero el número llega del
    // cliente: un NaN o un negativo aquí daría una cantidad de cripto absurda.
    if (!Number.isFinite(cantidad) || cantidad <= 0) {
        return safeReply(interaction, { content: '❌ La cantidad tiene que ser un número mayor que cero.', ephemeral: true });
    }

    const datos = await cripto.obtenerPrecios(divisa);
    const precioUnidad = datos.ok ? datos.precios[moneda.ticker] : null;
    const monto = cripto.convertir(cantidad, precioUnidad);

    // Sin precio no se inventa nada. Es dinero: un número aproximado "por no
    // dejar el comando vacío" es peor que decir que no se pudo.
    if (monto === null) {
        return safeReply(interaction, {
            content: `${CRYPTO_E.alert} No se pudo consultar el precio de **${moneda.nombre}** ahora mismo. Inténtalo en un momento.`,
            ephemeral: true,
        });
    }

    return safeReply(interaction, {
        ...v2.tarjetaPayload({
            color: 0x2B2D31,
            texto: buildCryptoTexto({
                moneda, cantidad, divisa, precioUnidad, monto,
                edadMs: datos.edadMs, rancio: datos.rancio,
            }),
            filas: [buildCryptoRow(moneda.ticker)],
        }),
        ...(publico ? {} : { ephemeral: true }),
    });
}

// ── /avatar ───────────────────────────────────────────────────────────────────
// La ficha de un usuario de Roblox: su avatar en grande, la insignia de Premium
// si la tiene y sus números de seguidores, amigos y seguidos.
//
// Va como embed clásico y no como tarjeta V2 por una razón concreta: el PIE de
// un embed ya se pinta pequeño y EN GRIS, y debajo de la imagen. Es exactamente
// donde tienen que ir los tres números, y en un contenedor habría que imitarlo
// a mano. El nombre va en la DESCRIPCIÓN como encabezado, no en `setTitle()`,
// porque Discord no pinta los emojis del servidor en el título de un embed —
// ahí la insignia de Premium saldría como `<:premium:123>` en crudo.

function buildAvatarEmbed({ user, uid, avatarUrl, plus, seguidores, amigos, siguiendo }) {
    const perfil = `https://www.roblox.com/users/${uid}/profile`;
    const mostrado = user.displayName || user.name;

    // La insignia sólo aparece con un `true` explícito. `null` es "no se pudo
    // comprobar", y eso NO es lo mismo que "no tiene Plus": sin el dato no se
    // afirma nada.
    const insignia = plus === true
        ? ` ${config.ROBLOX_PLUS_EMOJI ?? '`PLUS`'}`
        : '';

    const cabecera = [
        `## ${mostrado}${insignia}`,
        `-# @${user.name} · \`${uid}\` · [Ver perfil](${perfil})`,
    ];
    if (user.hasVerifiedBadge) cabecera.push('-# <:true:1501213776878501899> Cuenta verificada por Roblox');

    const embed = new EmbedBuilder()
        .setColor(0x2B2D31)
        .setDescription(cabecera.join('\n'))
        .setURL(perfil);

    if (avatarUrl) embed.setImage(avatarUrl);

    // El pie: pequeño, gris y bajo la imagen. Un número que no se pudo
    // consultar sale como "—" en vez de como 0, que sería decir que no tiene
    // ninguno.
    embed.setFooter({ text: buildAvatarPie({ seguidores, amigos, siguiendo }) });

    return embed;
}

function buildAvatarPie({ seguidores, amigos, siguiendo }) {
    const n = v => (typeof v === 'number' ? v.toLocaleString('es-MX') : '—');
    return `${n(seguidores)} seguidores · ${n(amigos)} amigos · ${n(siguiendo)} siguiendo`;
}

async function handleAvatar(interaction) {
    const ok = await safeDeferReply(interaction);
    if (!ok) return;

    const username = (interaction.options.getString('usuario') ?? '').trim();
    if (!username) {
        return safeEditReply(interaction, { content: '❌ Debes escribir un nombre de usuario de Roblox.' });
    }

    try {
        const user = await roblox.getUserByUsername(username);
        const uid  = user.id;

        // Todo en paralelo y tolerando fallos: la ficha se pinta con lo que
        // haya. Que Roblox no dé el número de amigos no puede dejar sin avatar.
        const [avatarUrl, seguidores, amigos, siguiendo, avanzado] = await Promise.allSettled([
            // Con fondo y a 720: el fondo de avatar que tenga equipado viene
            // ya pintado por Roblox, con su pose incluida.
            roblox.getAvatarImage(uid, { conFondo: true, size: '720x720' }),
            roblox.getFollowerCount(uid),
            roblox.getFriendCount(uid),
            roblox.getFollowingCount(uid),
            roblox.getUserAdvanced(uid),
        ]).then(r => r.map(x => (x.status === 'fulfilled' ? x.value : null)));

        await safeEditReply(interaction, {
            embeds: [buildAvatarEmbed({
                user, uid, avatarUrl,
                // El campo de Roblox se llama `premium` desde antes del
                // cambio de nombre; lo que representa hoy es Plus.
                plus: avanzado?.premium ?? null,
                seguidores, amigos, siguiendo,
            })],
        });
    } catch (err) {
        const status = err?.response?.status;
        console.error('[avatar] Error:', status, err?.message);
        const msg =
            (status === 404 || err?.message === 'not_found')
                ? '❌ Usuario no encontrado. Revisa el nombre e inténtalo de nuevo.'
            : status === 429
                ? '⏱️ Roblox está limitando las peticiones. Espera unos segundos e inténtalo de nuevo.'
                : '❌ No pude obtener la información. Revisa el nombre e inténtalo de nuevo.';
        await interaction.deleteReply().catch(() => {});
        await safeFollowUp(interaction, { content: msg, ephemeral: true });
    }
}

// ── /compras · /robuxgastados · /miscompras ───────────────────────────────────
// Los tres leen del MISMO sitio que el ranking de compradores: el registro de
// compras completadas, sin duplicados y reconstruido desde el canal de pedidos.
// Así ninguno puede dar una cifra distinta de la que da el ranking.
//
// Los dos primeros son del servidor y se publican: son la mejor prueba social
// que hay, números reales de compras hechas. Llevan además una línea con lo de
// quien lo usa, porque es lo primero que alguien quiere comparar. El tercero es
// sólo de quien lo usa, y va en privado.

const FID_E = {
    shop:  '<a:shop:1190502129748676650>',
    robux: '<a:robuxxx:1510070809366892604>',
    point: '<:point:1501212595464700104>',
};

// El nombre de quien usó el comando, tal y como se ve en el servidor. Se
// escapan los símbolos de markdown: un nombre con * o _ rompería el formato
// del resto de la línea.
function nombreDe(interaction) {
    const user = interaction.user;
    const nombre = interaction.member?.displayName ?? user.globalName ?? user.username;
    return String(nombre ?? '').replace(/([\\*_`~|>])/g, '\\$1');
}

function buildComprasTexto(userId, nombre = null) {
    const t = fidelidad.totalesServidor();
    const entrada = require('../utils/robuxLeaderboard').getEntry(userId);
    const misRobux = Number(entrada?.totalRobux) || 0;
    const misCompras = Number(entrada?.purchases) || 0;
    const tu = nombre ? `Tú (${nombre})` : 'Tú';

    return [
        `## ${FID_E.shop} Compras en 7x`,
        `**${t.compras.toLocaleString('es-MX')}** compras completadas por **${t.clientes.toLocaleString('es-MX')}** cliente${t.clientes === 1 ? '' : 's'}.`,
        '',
        misCompras > 0
            ? `-# ${tu} has comprado **${misRobux.toLocaleString('es-MX')} Robux** en ${misCompras} compra${misCompras === 1 ? '' : 's'}.`
            : '-# Todavía no has comprado. ¡La primera es la que cuenta!',
    ].join('\n');
}

function buildRobuxGastadosTexto(userId) {
    const t = fidelidad.totalesServidor();
    const entrada = require('../utils/robuxLeaderboard').getEntry(userId);
    const misRobux = Number(entrada?.totalRobux) || 0;
    const misCompras = Number(entrada?.purchases) || 0;

    return [
        `## ${FID_E.robux} Robux comprados en 7x`,
        `**${t.robux.toLocaleString('es-MX')} Robux** entregados a nuestros clientes.`,
        '',
        misRobux > 0
            ? `-# Tú has comprado **${misRobux.toLocaleString('es-MX')} Robux** en ${misCompras} compra${misCompras === 1 ? '' : 's'}.`
            : '-# Todavía no has comprado Robux con nosotros.',
    ].join('\n');
}

function buildMisComprasTexto(userId, nombre = null) {
    const F = fidelidad.F;
    const e = fidelidad.estado(userId);

    // La barra vuelve a 0 cada vez que se completa una ronda: sin decirlo, 0/5
    // justo después de la quinta compra parece que se borraron las compras.
    const rondaCompleta = e.progreso === 0 && e.compras > 0;
    const lineas = [
        nombre ? `## Fidelidad de ${nombre} en 7x` : '## Tu fidelidad en 7x',
        `${fidelidad.barra(e.progreso)} **${e.progreso}/${F.CADA}** compras`,
        ...(rondaCompleta
            ? [`✅ ¡Completaste ${e.ganados === 1 ? 'tus' : 'otras'} **${F.CADA}** compras y ganaste un **${F.DESCUENTO}%**! La barra empieza de nuevo para el siguiente.`]
            : []),
        `Te ${e.faltan === 1 ? 'falta' : 'faltan'} **${e.faltan}** compra${e.faltan === 1 ? '' : 's'} para ${rondaCompleta || e.ganados > 0 ? 'otro' : 'un'} **${F.DESCUENTO}% de descuento**.`,
    ];

    if (e.disponibles > 0) {
        lineas.push(
            '',
            `🎁 Tienes **${e.disponibles}** descuento${e.disponibles === 1 ? '' : 's'} del **${F.DESCUENTO}%** guardado${e.disponibles === 1 ? '' : 's'}.`,
            `-# Úsalo en la compra que tú elijas de hasta ${F.MAX_ROBUX.toLocaleString('es-MX')} Robux: te lo ofreceremos al confirmarla.`,
        );
    }

    lineas.push(
        '',
        '### Tus totales',
        `${FID_E.point} Compras completadas: **${e.comprasTotales.toLocaleString('es-MX')}**`,
        // Las de antes de que existiera la fidelidad no cuentan para ella: si no
        // se dice, 13 compras y la barra en 0/5 no cuadran.
        ...(e.compras !== e.comprasTotales
            ? [`${FID_E.point} Cuentan para la fidelidad: **${e.compras.toLocaleString('es-MX')}** (las de desde el <t:${Math.floor(Date.parse(F.INICIO) / 1000)}:D>)`]
            : []),
        `${FID_E.point} Descuentos ganados: **${e.ganados}** · usados: **${e.usados}**`,
        '',
        `-# Cada ${F.CADA} compras ganas un ${F.DESCUENTO}% para una compra de hasta ${F.MAX_ROBUX.toLocaleString('es-MX')} Robux, y la barra vuelve a empezar. Una compra cuenta cuando se confirma el pago.`,
    );

    return lineas.join('\n');
}

async function handleCompras(interaction) {
    await safeReply(interaction, v2.tarjetaPayload({ color: 0x2B2D31, texto: buildComprasTexto(interaction.user.id, nombreDe(interaction)) }));
}

async function handleRobuxGastados(interaction) {
    await safeReply(interaction, v2.tarjetaPayload({ color: 0x2B2D31, texto: buildRobuxGastadosTexto(interaction.user.id) }));
}

// Se publica en el canal, como los otros dos: el progreso de cada cliente
// anima a los demás. Por eso lleva el nombre de quien lo pidió en el título —
// "Tu fidelidad" a secas, leído por otro, no diría de quién es.
async function handleMisCompras(interaction) {
    await safeReply(interaction, v2.tarjetaPayload({
        color: 0x2B2D31,
        texto: buildMisComprasTexto(interaction.user.id, nombreDe(interaction)),
    }));
}

// ── /invitaciones ─────────────────────────────────────────────────────────────
// Las invitaciones de alguien (o las tuyas). Público, como /miscompras: ver el
// progreso de otros anima a invitar.

function buildInvitacionesTexto(userId, nombre) {
    const r = invitaciones.resumenDe(userId);
    const I = invitaciones.I;
    const n = (x, s, p) => `**${x}** ${x === 1 ? s : p}`;
    const puesto = x => (x ? `**#${x}**` : 'sin puesto');

    let entrada;
    if (r.invitadoPor) entrada = `Entró invitado por <@${r.invitadoPor}>`;
    else if (r.entroPor === 'vanity') entrada = 'Entró con la URL personalizada del servidor';
    else entrada = 'No hay registro de con qué invitación entró';

    return [
        `## Invitaciones de ${nombre}`,
        `<a:star:1514369366878064650> Esta semana: ${n(r.semana, 'invitación', 'invitaciones')} · puesto ${puesto(r.puestoSemana)}`,
        `<:point:1501212595464700104> De todos los tiempos: ${n(r.validas, 'invitación válida', 'invitaciones válidas')} · puesto ${puesto(r.puestoTotal)}`,
        '',
        '### Detalle',
        `<:true:1501213776878501899> Válidas: **${r.validas}**`,
        `🚪 Salieron del servidor: **${r.salieron}**`,
        `<:alert:1501220021035204658> Falsas o sospechosas: **${r.falsas}**`,
        `↩️ Repetidas (ya habían entrado): **${r.repetidas}**`,
        '',
        `-# ${entrada}.`,
        `-# Solo cuentan cuentas con más de ${I.MIN_DIAS_CUENTA} días que entran por primera vez y siguen en el servidor.`,
    ].join('\n');
}

async function handleInvitaciones(interaction) {
    const user = interaction.options?.getUser?.('usuario') ?? interaction.user;
    const miembro = user.id === interaction.user.id ? interaction.member : interaction.options?.getMember?.('usuario');
    const nombre = String(miembro?.displayName ?? user.globalName ?? user.username ?? '').replace(/([\*_`~|>])/g, '\$1');
    await safeReply(interaction, {
        ...v2.tarjetaPayload({
            color: 0x2B2D31,
            texto: buildInvitacionesTexto(user.id, nombre),
            thumbnail: user.displayAvatarURL?.({ size: 256 }) ?? null,
        }),
        allowedMentions: { parse: [] },
    });
}

// ── /gactive ──────────────────────────────────────────────────────────────────
// Enciende o apaga las consultas de días de una comunidad en Check Group's.
// Distinto de /groupactive, que es el estado de ENVÍO de Robux.

async function handleGActive(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const clave = interaction.options.getString('grupo');
    const on = interaction.options.getString('estado') === 'on';
    const r = consultasGrupo.setDisponible(clave, on, interaction.user.id);
    if (!r.ok) {
        return safeReply(interaction, { content: '❌ Esa comunidad no existe en la configuración del bot.', ephemeral: true });
    }

    const label = config.CHECK_GROUPS[clave].label;
    const lineas = [
        on
            ? `<:working:1547108520669741157> Consultas de **${label}**: **ACTIVADAS** — los usuarios pueden consultar sus días.`
            : `<:down:1547141212530679899> Consultas de **${label}**: **DESACTIVADAS** — se responde que no está disponible en este momento.`,
        ...(r.changed ? [] : ['-# Ya estaba así: no ha cambiado nada.']),
        '',
        '**Estado de las consultas**',
        ...consultasGrupo.getState().map(g =>
            `${g.disponible ? '<:working:1547108520669741157>' : '<:down:1547141212530679899>'} ${g.label} — ${g.disponible ? 'on' : 'off'}`),
    ];

    await safeReply(interaction, { content: lineas.join('\n'), ephemeral: true });
}

// ── /ticketactive ─────────────────────────────────────────────────────────────
// Enciende o apaga un apartado del panel de tickets, con la razón que verá quien
// lo intente abrir. Después repinta el panel para que marque el apartado.

async function handleTicketActive(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const id = interaction.options.getString('apartado');
    const on = interaction.options.getString('estado') === 'on';
    const opcion = PANEL_OPCIONES.find(o => o.id === id);
    if (!opcion) {
        return safeReply(interaction, { content: '❌ Ese apartado no existe en el panel.', ephemeral: true });
    }

    // Diferido: repintar el panel sube el banner y puede pasar de 3 segundos.
    await safeDeferReply(interaction, { ephemeral: true });

    const r = apartados.setEstado(id, on, interaction.options.getString('razon'), interaction.user.id);
    let panelOk = true;
    try {
        await ensurePanel(interaction.client);
    } catch (err) {
        panelOk = false;
        console.warn('[ticketactive] No se pudo actualizar el panel:', err.message);
    }

    const ON = '<:working:1547108520669741157>', OFF = '<:down:1547141212530679899>';
    const lineas = [
        on
            ? `${ON} Tickets de **${opcion.label}**: **ACTIVADOS** — se pueden abrir con normalidad.`
            : `${OFF} Tickets de **${opcion.label}**: **DESACTIVADOS**\n**Motivo que verán:** ${apartados.estado(id).razon}`,
        ...(r.changed ? [] : ['-# Ya estaba así: no ha cambiado nada.']),
        ...(panelOk ? [] : ['-# ⚠️ El cambio se guardó, pero no se pudo actualizar el panel. Se actualizará al reiniciar el bot.']),
        '',
        '**Estado de los apartados**',
        ...PANEL_OPCIONES.filter(o => (o.activo ? o.activo() : true)).map(o => {
            const e = apartados.estado(o.id);
            return `${e.activo ? ON : OFF} ${o.label} — ${e.activo ? 'on' : `off · ${e.razon}`}`;
        }),
    ];

    await safeEditReply(interaction, { content: lineas.join('\n') });
}

// ── /msg ──────────────────────────────────────────────────────────────────────
// El bot escribe lo que pone el owner, como un mensaje suyo normal: se envía
// con channel.send y NO como respuesta a la interacción, así que no sale el
// "X usó /msg" encima. La confirmación es efímera: sólo la ve quien lo lanzó.
//
// Las opciones de texto de un comando no admiten saltos de línea: se escribe
// \n donde se quiera uno.

function textoDeMsg(crudo) {
    return (crudo ?? '').replace(/\\n/g, '\n').trim();
}

async function handleMsg(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }

    const texto   = textoDeMsg(interaction.options.getString('mensaje'));
    const archivo = interaction.options.getAttachment?.('archivo') ?? null;
    if (!texto && !archivo) {
        return safeReply(interaction, { content: '❌ Escribe un mensaje o adjunta un archivo.', ephemeral: true });
    }

    // Diferido: con un archivo, subirlo puede pasar de los 3 segundos que da
    // Discord para responder.
    await safeDeferReply(interaction, { ephemeral: true });

    const elegido = interaction.options.getChannel?.('canal') ?? null;
    let canal = elegido ? await interaction.client.channels.fetch(elegido.id).catch(() => null) : interaction.channel;
    if (typeof canal?.send !== 'function') {
        return safeEditReply(interaction, { content: '❌ No puedo escribir en ese canal.' });
    }

    try {
        await canal.send({
            ...(texto ? { content: texto } : {}),
            ...(archivo ? { files: [{ attachment: archivo.url, name: archivo.name }] } : {}),
            // Lo escribe el owner a propósito: si pone una mención, que avise.
            allowedMentions: { parse: ['users', 'roles', 'everyone'] },
        });
    } catch (err) {
        return safeEditReply(interaction, { content: `❌ No se pudo enviar el mensaje: ${err.message}` });
    }

    await safeEditReply(interaction, { content: `✅ Mensaje enviado en <#${canal.id}>.` });
}

// ── /notifier ─────────────────────────────────────────────────────────────────
// El notificador del catálogo oficial de Roblox (utils/robloxNotifier.js).

async function handleNotifier(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }
    const notifier = require('../utils/robloxNotifier');
    const sub = interaction.options.getSubcommand();

    if (sub === 'canal') {
        const canal = interaction.options.getChannel('canal');
        notifier.setCanal(canal.id);
        return safeReply(interaction, {
            content: `✅ Notificador de Roblox **activado** en <#${canal.id}>.\n` +
                '-# El primer ciclo sólo memoriza el catálogo actual; desde ahí se avisa de todo lo nuevo. Usa `/notifier prueba` para ver el formato.',
            ephemeral: true,
        });
    }

    if (sub === 'off' || sub === 'on') {
        notifier.setActivo(sub === 'on');
        return safeReply(interaction, {
            content: sub === 'on' ? '✅ Notificador de Roblox **encendido**.' : '⏸️ Notificador de Roblox **apagado**. Nada se envía hasta `/notifier on`.',
            ephemeral: true,
        });
    }

    if (sub === 'prueba') {
        await safeDeferReply(interaction, { ephemeral: true });
        const r = notifier.resumen();
        if (!r.canal) return safeEditReply(interaction, { content: '❌ Primero elige un canal con `/notifier canal`.' });
        const n = await notifier.enviarPrueba(interaction.client).catch(err => {
            console.warn('[notifier] prueba:', err.message);
            return 0;
        });
        return safeEditReply(interaction, {
            content: n ? `✅ Mensaje de prueba enviado a <#${r.canal}>.` : '❌ No se pudo enviar la prueba (Roblox no respondió o el canal no es válido).',
        });
    }

    // estado
    const r = notifier.resumen();
    const c = config.ROBLOX_NOTIFIER;
    return safeReply(interaction, {
        content: [
            '**Notificador de Roblox**',
            `Estado: ${r.activo && r.canal ? '🟢 activo' : '🔴 inactivo'}`,
            `Canal: ${r.canal ? `<#${r.canal}>` : 'sin elegir'}`,
            `Menciona a: ${c.MENCION_USER_ID ? `<@${c.MENCION_USER_ID}>` : 'nadie'}`,
            `Items oficiales vistos: ${r.itemsVistos}${r.feedIniciado ? '' : ' (aún sin iniciar)'}`,
            `Limiteds vigilados: ${r.limitedsVigilados}${r.ofertasIniciado ? '' : ' (aún sin iniciar)'}`,
            `Ganga = ≥${Math.round(c.OFERTA_DESCUENTO_MIN * 100)}% bajo el RAP, RAP ≥ R$ ${c.OFERTA_RAP_MIN.toLocaleString('en-US')}`,
        ].join('\n'),
        ephemeral: true,
        allowedMentions: { parse: [] },
    });
}

// ── /promos ───────────────────────────────────────────────────────────────────
// El estado de las promociones por MD, o una prueba que le llega al propio
// owner, con sus datos de comprador si los tiene (sin apuntar nada).
async function handlePromos(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }
    const promos = require('../utils/promociones');
    await safeDeferReply(interaction, { ephemeral: true });

    if (interaction.options.getString('accion') === 'prueba') {
        const ok = await promos.enviarPrueba(interaction.client, interaction.user.id);
        return safeEditReply(interaction, {
            content: ok
                ? '📨 Te mandé por MD una prueba del recordatorio. No se apuntó como enviado ni sale en el registro.'
                : '❌ No pude mandarte el MD. ¿Tienes los MDs del servidor cerrados?',
        });
    }

    const e = promos.resumenEstado();
    const P = config.PROMOS;
    return safeEditReply(interaction, {
        content: [
            `## 📨 Promociones por MD · ${P.ACTIVO ? 'activas' : '**desactivadas**'}`,
            `**${e.clientes}** clientes · **${e.bajas}** dados de baja`,
            `**${e.semana}** mensajes en los últimos 7 días · **${e.pendientes}** por mandar ahora (van de ${P.MAX_POR_RONDA} en ${P.MAX_POR_RONDA} cada ${P.REVISION_MIN} min)`,
            `-# Resumen ${P.DIAS_RESUMEN} día(s) después de cada compra · recordatorio a los ${P.DIAS_INACTIVO} días sin comprar, máx. 1 cada ${P.DIAS_ENTRE_AVISOS} · referencia ${P.PRECIO_ROBLOX_POR_1K} MXN por 1,000 en Roblox.`,
        ].join('\n'),
    });
}

module.exports = {
    handleNotifier,
    handleOutfit, handlePagos, handlePagoVerified, handleOffer, handleClose,
    handleHeadless, handleGroupActive, handleTopCompradores, handleCrypto, handleAvatar,
    handleCompras, handleRobuxGastados, handleMisCompras, handleInvitaciones, handleGActive, handleMsg, handleTicketActive, handlePromos,
    refreshCouponEmbed,
    __test: { buildCryptoTexto, buildCryptoRow, segundos, minutos, buildAvatarEmbed, buildAvatarPie, buildComprasTexto, buildRobuxGastadosTexto, buildMisComprasTexto, buildInvitacionesTexto, textoDeMsg },
};
