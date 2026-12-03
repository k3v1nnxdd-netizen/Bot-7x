'use strict';

const fs = require('fs');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const EXITOSO_PATH   = './exitosoemoji.gif';
const EXITOSO_NAME   = 'exitosoemoji.gif';
const EXITOSO_EXISTS = fs.existsSync(EXITOSO_PATH);
const { isGone, safeReply, safeEditReply, safeDeferReply, safeShowModal } = require('../utils/safe');
const { isLocked, lock } = require('../utils/spam');
const { esAdminDeInteraccion, puedeGestionarTicket } = require('../utils/permisos');
const tickets            = require('../utils/tickets');
const transcripcion      = require('../utils/transcripcion');
const { buildOtraCosaModal, buildDuelsModal, buildCalcDineroModal, buildCalcRobuxModal, buildGpDineroModal, buildGpRobuxModal, buildVerifModal, buildComentarioModal, MOTIVOS_COMENTARIO } = require('./modals');
const { buildRefRow, sendPurchaseDM } = require('../utils/purchaseDm');
const reviews            = require('../utils/reviews');
const { requestReview, finalizeReview, cerrarResena, buildReviewPayload, actualizarComentario, PLAZO_MS: PLAZO_RESENA_MS } = require('../utils/reviewFlow');
const fidelidad          = require('../utils/fidelidad');
const { sendOrderCompletionSummary } = require('../utils/orderNotify');
const { startSeguidoresTicket, handleSeguidoresButton } = require('./seguidoresFlow');
const { handleCheckGroupButton } = require('./checkGroupFlow');
const { handleHeadlessButton } = require('./headlessFlow');
const { startAlianzaTicket, handleAlianzaButton } = require('./alianzaFlow');
const { buildCompraModal, handleCompraButton, onGpLink, onPlusStock, onPlusStockRespuesta } = require('./compraFlow');
const { onPlusDinero, onPlusRobux } = require('../plus');
const { handlePromocionButton } = require('./promocionFlow');
const { handleRebajaButton } = require('./rebajaFlow');
const { handleGroupsPageButton } = require('./groupLicenses');
const { handleMetodosButton, handleCopiarButton, BOTONES: METODOS_BUTTONS, COPY_BOTONES } = require('../metodos');
const v2                 = require('../utils/panelV2');
const { handleCopiarAnuncio } = require('../anuncio');
const apartados          = require('../utils/apartadosTicket');
const { OPCIONES: PANEL_OPCIONES } = require('../panel');
const config             = require('../config');

// ── Countdown timers per ticket channel ───────────────────────────────────────

const timers = new Map(); // channelId -> { interval, timeout }

function clearTimers(channelId) {
    const t = timers.get(channelId);
    if (!t) return;
    clearInterval(t.interval);
    clearTimeout(t.timeout);
    timers.delete(channelId);
}

function buildAutoCloseEmbed(minutes) {
    return new EmbedBuilder()
        .setColor(0x2B2D31)
        .setTitle('Cierre automatico programado')
        .setDescription(`Este ticket se cerrara automaticamente en **${minutes} minutos**.`)
        .setFooter({ text: 'Gracias por comprar en 7x Community' })
        .setTimestamp();
}

// ── Channel classification ────────────────────────────────────────────────────

const PANEL_BUTTONS  = new Set(['comprar', 'comprar_gamepass', 'comprar_plus', 'alianza', 'otra_cosa', 'duels', 'seguidores']);
const CALC_BUTTONS   = new Set(['calc_dinero', 'calc_robux']);
const GAMEPASS_BUTTONS = new Set(['gp_dinero', 'gp_robux']);
const PLUS_BUTTONS = new Set(['plus_dinero', 'plus_robux']);
const HEADLESS_BUTTONS = new Set(['headless_comprar']);
const VERIF_BUTTONS  = new Set(['verif_check']);
const ANUNCIO_BUTTONS = new Set(['anuncio_copiar']);
const TICKET_BUTTONS = new Set(['confirmar_pago', 'cerrar_ticket', 'confirmar_cerrar', 'cancelar_cerrar', 'gp_link', 'plus_stock', 'plus_hay_stock', 'plus_sin_stock']);
// Derivado de config.CHECK_GROUPS en vez de escrito a mano: el customId de
// cada boton del panel es literalmente `cg_<clave>`, asi que anadir una cuarta
// comunidad en config no puede dejarse a medias aqui.
const CHECKGROUP_BUTTONS = new Set(Object.keys(config.CHECK_GROUPS).map(clave => `cg_${clave}`));

function isTicketChannel(interaction) {
    return (
        interaction.channel?.parentId === config.CATEGORIES.TICKETS &&
        Boolean(tickets.getOwner(interaction.channel))
    );
}

async function renameChannel(channel, names, logPrefix) {
    for (const name of names) {
        try { await channel.setName(name); return true; }
        catch (err) { console.error(`${logPrefix} rename to "${name}" failed:`, err.message); }
    }
    return false;
}

// ── guardButton ───────────────────────────────────────────────────────────────
// Returns false (and optionally replies) if the interaction must be rejected.
// NEVER defers — so callers always get a fresh interaction token.

async function guardButton(interaction) {
    // Hard stop: interaction already responded — nothing we can do
    if (interaction.replied || interaction.deferred) return false;

    // Panel-only buttons must come from the panel channel
    if (PANEL_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.PANEL) {
        await safeReply(interaction, { content: 'Usa los botones del panel oficial para crear tickets.', ephemeral: true });
        return false;
    }

    // Apartado apagado con /ticketactive: no se abre, y se dice por qué.
    if (PANEL_BUTTONS.has(interaction.customId) && !apartados.disponible(interaction.customId)) {
        const opcion = PANEL_OPCIONES.find(o => o.id === interaction.customId);
        await safeReply(interaction, {
            content: apartados.mensajeNoDisponible(opcion?.label ?? interaction.customId,
                apartados.estado(interaction.customId).razon, apartados.disponible('otra_cosa')),
            ephemeral: true,
        });
        return false;
    }

    // Calc buttons must come from the calc channel
    if (CALC_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.CALC) {
        await safeReply(interaction, { content: 'Usa los botones del canal de calculadora.', ephemeral: true });
        return false;
    }

    // Gamepass buttons must come from the gamepass channel
    if (GAMEPASS_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.GAMEPASS) {
        await safeReply(interaction, { content: 'Usa los botones del canal de precios por gamepass.', ephemeral: true });
        return false;
    }

    // Plus buttons must come from the Plus price channel
    if (PLUS_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.PLUS) {
        await safeReply(interaction, { content: 'Usa los botones del canal de precios por Plus.', ephemeral: true });
        return false;
    }

    // Headless buttons must come from the headless sale channel
    if (HEADLESS_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.HEADLESS) {
        await safeReply(interaction, { content: 'Usa el botón del panel oficial del Headless Horseman.', ephemeral: true });
        return false;
    }

    // Verif buttons must come from the verif channel
    if (VERIF_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.VERIF) {
        await safeReply(interaction, { content: 'Usa los botones del canal de verificación.', ephemeral: true });
        return false;
    }

    // El botón de copiar el anuncio sólo existe en el canal del anuncio
    if (ANUNCIO_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.ANUNCIO) {
        await safeReply(interaction, { content: 'Usa el botón del panel oficial del anuncio.', ephemeral: true });
        return false;
    }

    // Ticket-only buttons must come from an active ticket channel
    if (TICKET_BUTTONS.has(interaction.customId) && !isTicketChannel(interaction)) {
        await safeReply(interaction, { content: 'Este boton solo funciona dentro de un ticket activo.', ephemeral: true });
        return false;
    }

    // Check Group panel buttons must come from the check group channel
    if (CHECKGROUP_BUTTONS.has(interaction.customId) && interaction.channelId !== config.CHANNELS.CHECKGROUP) {
        await safeReply(interaction, { content: 'Usa los botones del panel oficial de Check Group.', ephemeral: true });
        return false;
    }

    // Los botones del ticket de alianza (ali_*) también son solo de dentro del
    // ticket: fuera no hay nada que rellenar ni a quién atribuirlo.
    if (interaction.customId.startsWith('ali_') && !isTicketChannel(interaction)) {
        await safeReply(interaction, { content: 'Este boton solo funciona dentro de un ticket activo.', ephemeral: true });
        return false;
    }

    // Seguidores flow buttons (seg_platform_*, seg_askqty_*, seg_quality_*) are ticket-only too
    if (interaction.customId.startsWith('seg_') && !isTicketChannel(interaction)) {
        await safeReply(interaction, { content: 'Este boton solo funciona dentro de un ticket activo.', ephemeral: true });
        return false;
    }

    // Per-user per-button per-message anti-spam (covers double-clicks and autoclickers)
    const messageId = interaction.message?.id ?? interaction.channelId ?? 'unknown';
    const key = `button:${interaction.customId}:${interaction.user.id}:${messageId}`;
    if (isLocked(key)) {
        await safeReply(interaction, { content: 'Espera un momento antes de volver a tocar ese boton.', ephemeral: true });
        return false;
    }
    lock(key, config.TIMEOUTS.BUTTON_LOCK_MS ?? config.TIMEOUTS.LOCK_MS);

    return true;
}

// ── Individual handlers ───────────────────────────────────────────────────────
// Every handler starts with an explicit guard.
// Handlers that show a modal NEVER defer first.
// Handlers that defer NEVER show a modal.

async function onComprar(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const userId = interaction.user.id;

    // Secondary per-user lock — blocks even if user hits two different panel messages
    if (isLocked(`btn:comprar:${userId}`)) {
        return safeReply(interaction, { content: '⏳ Espera un momento antes de intentar de nuevo.', ephemeral: true });
    }
    lock(`btn:comprar:${userId}`, config.TIMEOUTS.LOCK_MS);

    if (await tickets.hasActiveTicket(interaction.guild, userId)) {
        return safeReply(interaction, { content: '❌ Ya tienes un ticket abierto. Cierra el anterior antes de crear otro.', ephemeral: true });
    }

    // safeShowModal internally checks replied/deferred before calling showModal()
    await safeShowModal(interaction, buildCompraModal('comunidad'));
}

async function onComprarGamepass(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const userId = interaction.user.id;

    if (isLocked(`btn:comprar:${userId}`)) {
        return safeReply(interaction, { content: '⏳ Espera un momento antes de intentar de nuevo.', ephemeral: true });
    }
    lock(`btn:comprar:${userId}`, config.TIMEOUTS.LOCK_MS);

    if (await tickets.hasActiveTicket(interaction.guild, userId)) {
        return safeReply(interaction, { content: '❌ Ya tienes un ticket abierto. Cierra el anterior antes de crear otro.', ephemeral: true });
    }

    await safeShowModal(interaction, buildCompraModal('gamepass'));
}

async function onComprarPlus(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const userId = interaction.user.id;

    if (isLocked(`btn:comprar:${userId}`)) {
        return safeReply(interaction, { content: '⏳ Espera un momento antes de intentar de nuevo.', ephemeral: true });
    }
    lock(`btn:comprar:${userId}`, config.TIMEOUTS.LOCK_MS);

    if (await tickets.hasActiveTicket(interaction.guild, userId)) {
        return safeReply(interaction, { content: '❌ Ya tienes un ticket abierto. Cierra el anterior antes de crear otro.', ephemeral: true });
    }

    await safeShowModal(interaction, buildCompraModal('plus'));
}

async function onOtraCosa(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const userId = interaction.user.id;

    if (isLocked(`btn:soporte:${userId}`)) {
        return safeReply(interaction, { content: '⏳ Espera un momento antes de intentar de nuevo.', ephemeral: true });
    }
    lock(`btn:soporte:${userId}`, config.TIMEOUTS.LOCK_MS);

    if (await tickets.hasActiveTicket(interaction.guild, userId)) {
        return safeReply(interaction, { content: '❌ Ya tienes un ticket abierto. Cierra el anterior antes de crear otro.', ephemeral: true });
    }

    await safeShowModal(interaction, buildOtraCosaModal());
}

async function onDuels(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const userId = interaction.user.id;

    if (isLocked(`btn:duels:${userId}`)) {
        return safeReply(interaction, { content: '⏳ Espera un momento antes de intentar de nuevo.', ephemeral: true });
    }
    lock(`btn:duels:${userId}`, config.TIMEOUTS.LOCK_MS);

    if (await tickets.hasActiveTicket(interaction.guild, userId)) {
        return safeReply(interaction, { content: '❌ Ya tienes un ticket abierto. Cierra el anterior antes de crear otro.', ephemeral: true });
    }

    await safeShowModal(interaction, buildDuelsModal());
}

async function onConfirmarPago(interaction) {
    if (interaction.replied || interaction.deferred) return;

    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este botón.', ephemeral: true });
    }

    const channelId = interaction.channelId;

    if (tickets.getType(interaction.channel) !== 'comprar') {
        return safeReply(interaction, { content: '❌ Este botón solo funciona en tickets de compra.', ephemeral: true });
    }

    if (tickets.isConfirmed(channelId)) {
        return safeReply(interaction, { content: '❌ Este pago ya fue confirmado.', ephemeral: true });
    }

    if (isLocked(`pago:${channelId}`)) {
        return safeReply(interaction, { content: '⏳ Este pago ya se está procesando.', ephemeral: true });
    }
    lock(`pago:${channelId}`, 6000);

    // Mark confirmed synchronously — any concurrent handler arriving after this
    // will be blocked by isConfirmed() above
    tickets.markConfirmed(channelId);

    const ownerId = tickets.getOwner(interaction.channel);
    const mention = ownerId ? `<@${ownerId}>` : 'Usuario';

    // Tarjeta y no embed: así el botón de dejar referencia queda DENTRO del
    // bloque en vez de colgando debajo. El emoji del título sólo se pinta
    // porque ahora es un encabezado de texto — en el título de un embed
    // Discord lo imprimía crudo.
    const replyPayload = v2.tarjetaPayload({
            color: 0x2B2D31,
            mencion: ownerId ? `<@${ownerId}>` : null,
            texto:
                '## <:truepurple:1501214679400190086> PAGO EXITOSO\n\n' +
                `<:member:1501261625523699892> ${mention}, ¡tu pago fue confirmado y tus Robux ya fueron enviados a tu cuenta!\n\n` +
                '<:alert:1501220021035204658> Si aún no los ves, Roblox puede retenerlos en estado **Pendiente** por seguridad (normalmente **5-10 min**, máximo **10 días**).\n\n' +
                '<:point:1501212595464700104> Revisa el estado de tus Robux aquí: [ver transacciones](<https://www.roblox.com/transactions>)\n\n' +
                '<:truepurple:1501214679400190086> ¡Gracias por tu compra!',
            thumbnail: EXITOSO_EXISTS ? `attachment://${EXITOSO_NAME}` : null,
            filas: [buildRefRow()],
        }, EXITOSO_EXISTS ? [{ attachment: EXITOSO_PATH, name: EXITOSO_NAME }] : []);
    await safeReply(interaction, replyPayload);

    if (ownerId) {
        // El descuento de fidelidad se gasta AQUÍ, al confirmarse el pago, y no
        // al abrir el ticket: si el ticket se cierra sin pagar, el cliente
        // conserva su descuento para otra compra. isConfirmed() de arriba
        // impide que un segundo clic lo gaste dos veces.
        //
        // Va en su propio try: si esto falla, la reseña, el DM, el registro
        // del pedido y el cierre automático tienen que salir igual.
        try {
            if (tickets.getTicketData(interaction.channel)?.pedido?.descuentoFidelidad) {
                fidelidad.usar(ownerId);
            }
        } catch (err) {
            console.error('[buttons] fidelidad.usar failed:', err.message);
        }

        await sendPurchaseDM(interaction.client, ownerId);
        await requestReview(interaction.client, interaction.channel, channelId, ownerId);
        await sendOrderCompletionSummary(interaction.client, interaction.channel, ownerId);
    }

    try {
        const member = ownerId ? await interaction.guild.members.fetch(ownerId).catch(() => null) : null;
        const cleanName = (member?.user.username ?? 'user').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'user';
        await renameChannel(interaction.channel, [`pago-${cleanName}`, 'pago-user'], '[buttons]');
    } catch (err) {
        console.error('[buttons] rename failed:', err.message);
    }

    await startAutoClose(interaction.channel, { cerradoPor: interaction.user, motivo: 'Pago confirmado (cierre automático a los 10 minutos)' });
}

async function onCerrarTicket(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const ownerId = tickets.getOwner(interaction.channel);
    if (!puedeGestionarTicket(interaction.user.id, ownerId)) {
        return safeReply(interaction, { content: '❌ Solo el creador del ticket o un administrador pueden cerrarlo.', ephemeral: true });
    }

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('confirmar_cerrar').setLabel('Sí, cerrar ticket').setStyle(ButtonStyle.Danger).setEmoji('✅'),
        new ButtonBuilder().setCustomId('cancelar_cerrar').setLabel('Cancelar').setStyle(ButtonStyle.Secondary).setEmoji('❌')
    );

    await safeReply(interaction, {
        ...v2.tarjetaPayload({
            color: 0xFFA500,
            texto:
                '## ⚠️ CONFIRMAR CIERRE DE TICKET\n\n' +
                '¿Estás seguro de que quieres cerrar este ticket?\n\n' +
                '**Esta acción es irreversible y eliminará el canal.**',
            filas: [row],
        }),
        ephemeral: true,
    });
}

async function onConfirmarCerrar(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const channelId = interaction.channelId;
    const ownerId   = tickets.getOwner(interaction.channel);

    if (!puedeGestionarTicket(interaction.user.id, ownerId)) {
        return safeReply(interaction, { content: '❌ Solo el creador del ticket o un administrador pueden cerrarlo.', ephemeral: true });
    }

    if (isLocked(`cerrar:${channelId}`)) {
        return safeReply(interaction, { content: '⏳ El ticket ya se está cerrando.', ephemeral: true });
    }
    lock(`cerrar:${channelId}`, 10000);

    await safeReply(interaction, { content: '🔒 Cerrando ticket en 5 segundos...', ephemeral: true });

    setTimeout(async () => {
        clearTimers(channelId);
        await transcripcion.guardar(interaction.channel, { cerradoPor: interaction.user, motivo: 'Cerrado con el botón "Cerrar ticket"' });
        try { await interaction.channel.delete(); }
        catch (err) { console.error('[buttons] close-delete failed:', err.message); }
    }, config.TIMEOUTS.MANUAL_CLOSE_MS);
}

async function onCancelarCerrar(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const ownerId = tickets.getOwner(interaction.channel);
    if (!puedeGestionarTicket(interaction.user.id, ownerId)) {
        return safeReply(interaction, { content: '❌ Solo el creador del ticket o un administrador pueden cancelar.', ephemeral: true });
    }
    try { await interaction.message.delete(); } catch {}
    await safeReply(interaction, { content: '✅ Cierre del ticket cancelado.', ephemeral: true });
}

// ── Verif handler ─────────────────────────────────────────────────────────────

async function onVerifCheck(interaction) {
    if (interaction.replied || interaction.deferred) return;
    const ok = await safeShowModal(interaction, buildVerifModal());
    if (!ok) await safeReply(interaction, { content: '❌ No se pudo abrir el formulario. Intenta de nuevo.', ephemeral: true });
}

// ── Gamepass handlers ─────────────────────────────────────────────────────────

async function onGpDinero(interaction) {
    if (interaction.replied || interaction.deferred) return;
    const ok = await safeShowModal(interaction, buildGpDineroModal());
    if (!ok) await safeReply(interaction, { content: '❌ No se pudo abrir el formulario. Intenta de nuevo.', ephemeral: true });
}

async function onGpRobux(interaction) {
    if (interaction.replied || interaction.deferred) return;
    const ok = await safeShowModal(interaction, buildGpRobuxModal());
    if (!ok) await safeReply(interaction, { content: '❌ No se pudo abrir el formulario. Intenta de nuevo.', ephemeral: true });
}

// ── Calc handlers ─────────────────────────────────────────────────────────────

async function onCalcDinero(interaction) {
    if (interaction.replied || interaction.deferred) return;
    const ok = await safeShowModal(interaction, buildCalcDineroModal());
    if (!ok) await safeReply(interaction, { content: '❌ No se pudo abrir el formulario. Intenta de nuevo.', ephemeral: true });
}

async function onCalcRobux(interaction) {
    if (interaction.replied || interaction.deferred) return;
    const ok = await safeShowModal(interaction, buildCalcRobuxModal());
    if (!ok) await safeReply(interaction, { content: '❌ No se pudo abrir el formulario. Intenta de nuevo.', ephemeral: true });
}

// ── Review rating handler (button lives in both a ticket channel and a DM) ────

async function onReviewRate(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const ticketChannelId = interaction.customId.slice('review_rate:'.length);
    const review = reviews.getReview(ticketChannelId);

    if (!review) {
        return safeReply(interaction, { content: '❌ Esta solicitud de reseña ya no es válida.', ephemeral: true });
    }
    if (review.rating !== null) {
        return safeReply(interaction, { content: '❌ Esta compra ya fue calificada.', ephemeral: true });
    }
    if (interaction.user.id !== review.buyerId) {
        return safeReply(interaction, { content: '❌ Solo el comprador puede calificar esta compra.', ephemeral: true });
    }

    // Los DMs enviados antes de las estrellas tienen este botón. En vez del
    // formulario de antes, se le enseñan las estrellas: un solo camino.
    if (review.cerradoEn || reviews.estaVencida(review, PLAZO_RESENA_MS)) {
        await cerrarResena(interaction.client, ticketChannelId).catch(() => {});
        return safeReply(interaction, { content: '⏱️ El plazo para valorar esta compra terminó.', ephemeral: true });
    }
    return safeReply(interaction, { ...buildReviewPayload(review.buyerId, ticketChannelId, 'abierta'), ephemeral: true });
}

// ── Las estrellas ─────────────────────────────────────────────────────────────
// Un clic y valorado: review_star:<canal del ticket>:<1-5>.

async function onReviewStar(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const [, ticketChannelId, n] = interaction.customId.split(':');
    const score = Number(n);
    if (!Number.isInteger(score) || score < 1 || score > 5) return;

    const review = reviews.getReview(ticketChannelId);
    if (!review) {
        return safeReply(interaction, { content: '❌ Esta solicitud de reseña ya no es válida.', ephemeral: true });
    }
    if (interaction.user.id !== review.buyerId) {
        return safeReply(interaction, { content: '❌ Solo el comprador puede calificar esta compra.', ephemeral: true });
    }
    if (review.rating !== null) {
        return safeReply(interaction, { content: '❌ Esta compra ya fue calificada.', ephemeral: true });
    }

    // El plazo se mira aquí también, y no sólo en la revisión periódica: entre
    // dos revisiones pasan minutos, y en ese hueco un botón vencido no puede
    // seguir valiendo.
    if (review.cerradoEn || reviews.estaVencida(review, PLAZO_RESENA_MS)) {
        await cerrarResena(interaction.client, ticketChannelId).catch(() => {});
        return safeReply(interaction, { content: '⏱️ El plazo para valorar esta compra terminó.', ephemeral: true });
    }

    const via = interaction.channel?.isDMBased?.() ? 'dm' : 'ticket';
    if (!reviews.submitRating(ticketChannelId, interaction.user.id, score, null, via)) {
        return safeReply(interaction, { content: '❌ Esta compra ya fue calificada.', ephemeral: true });
    }

    await safeReply(interaction, { content: `✅ ¡Gracias! Calificaste la atención con **${score}/5**.`, ephemeral: true });
    await finalizeReview(interaction.client, ticketChannelId, score, null);
}

// ── El comentario ─────────────────────────────────────────────────────────────
// review_comment:<canal del ticket> abre el formulario. Lo de dentro del
// plazo y "una sola vez" se vuelve a comprobar al enviarlo (reviews.addComment):
// aquí sólo se evita abrir un formulario que no se va a poder enviar.

async function onReviewComment(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const ticketChannelId = interaction.customId.slice('review_comment:'.length);
    const review = reviews.getReview(ticketChannelId);
    if (!review) {
        return safeReply(interaction, { content: '❌ Esta solicitud de reseña ya no es válida.', ephemeral: true });
    }
    if (interaction.user.id !== review.buyerId) {
        return safeReply(interaction, { content: '❌ Solo el comprador puede comentar esta compra.', ephemeral: true });
    }
    if (review.comment) {
        return safeReply(interaction, { content: '❌ Ya dejaste un comentario en esta compra.', ephemeral: true });
    }
    const creada = Date.parse(review.createdAt);
    if (review.cerradoEn || (Number.isFinite(creada) && Date.now() - creada >= PLAZO_RESENA_MS)) {
        return safeReply(interaction, { content: '⏱️ El plazo para comentar esta compra terminó.', ephemeral: true });
    }

    await interaction.showModal(buildComentarioModal(ticketChannelId));
}

// review_frase:<canal del ticket>:<i> — el comentario de un clic: la frase
// config.RESENAS.FRASES[i] se guarda como su comentario. Las mismas reglas que
// el escrito (reviews.addComment): sólo el comprador, una vez, en plazo.
async function onReviewFrase(interaction) {
    if (interaction.replied || interaction.deferred) return;

    const [, ticketChannelId, i] = interaction.customId.split(':');
    const frase = config.RESENAS.FRASES[Number(i)];
    if (!frase) {
        return safeReply(interaction, { content: '❌ Esa frase ya no está disponible. Usa **Agregar comentario**.', ephemeral: true });
    }

    const r = reviews.addComment(ticketChannelId, interaction.user.id, frase, PLAZO_RESENA_MS);
    if (r !== 'ok') {
        return safeReply(interaction, { content: MOTIVOS_COMENTARIO[r] ?? '❌ No se pudo guardar el comentario.', ephemeral: true });
    }

    await safeReply(interaction, { content: `✅ ¡Gracias! Tu comentario **${frase}** se publicó con tu reseña.`, ephemeral: true });
    await actualizarComentario(interaction.client, ticketChannelId);
}

// ── Auto-close countdown (shared with /close command) ─────────────────────────

// `cierre` = quién lo provocó y por qué, para la transcripción.
async function startAutoClose(channel, cierre = {}) {
    const channelId = channel.id;
    clearTimers(channelId);

    let mins = 10;
    let countdownMsg = null;
    try { countdownMsg = await channel.send({ embeds: [buildAutoCloseEmbed(mins)] }); } catch {}

    const interval = setInterval(async () => {
        mins--;
        if (mins <= 0) return;
        try { await countdownMsg?.edit({ embeds: [buildAutoCloseEmbed(mins)] }); } catch {}
    }, config.TIMEOUTS.COUNTDOWN_TICK_MS);

    const timeout = setTimeout(async () => {
        clearTimers(channelId);
        await transcripcion.guardar(channel, {
            cerradoPor: cierre.cerradoPor ?? null,
            motivo: cierre.motivo ?? 'Cierre automático programado',
        });
        try { await channel.delete(); }
        catch (err) { console.error('[autoclose] delete failed:', err.message); }
    }, config.TIMEOUTS.PAYMENT_CLOSE_MS);

    timers.set(channelId, { interval, timeout });
}

// ── Router ────────────────────────────────────────────────────────────────────

const HANDLERS = {
    comprar:          onComprar,
    comprar_gamepass: onComprarGamepass,
    comprar_plus:     onComprarPlus,
    gp_link:          onGpLink,
    plus_stock:       onPlusStock,
    plus_hay_stock:   onPlusStockRespuesta,
    plus_sin_stock:   onPlusStockRespuesta,
    otra_cosa:        onOtraCosa,
    duels:            onDuels,
    seguidores:       startSeguidoresTicket,
    alianza:          startAlianzaTicket,
    headless_comprar: handleHeadlessButton,
    verif_check:      onVerifCheck,
    anuncio_copiar:   handleCopiarAnuncio,
    calc_dinero:      onCalcDinero,
    calc_robux:       onCalcRobux,
    gp_dinero:        onGpDinero,
    gp_robux:         onGpRobux,
    plus_dinero:      onPlusDinero,
    plus_robux:       onPlusRobux,
    // Promociones por MD: darse de baja o de alta (desde el propio MD).
    promo_baja:          (i) => require('../utils/promociones').alBoton(i),
    promo_alta:          (i) => require('../utils/promociones').alBoton(i),
    confirmar_pago:      onConfirmarPago,
    cerrar_ticket:       onCerrarTicket,
    confirmar_cerrar:    onConfirmarCerrar,
    cancelar_cerrar:     onCancelarCerrar,
    // Los dos Sets se derivan de metodos.js: anadir un metodo de pago, o una
    // moneda que copiar, no puede quedarse sin boton enrutado. Los datos que
    // entregan los de copiar (la cuenta, las direcciones) viven alli y solo
    // alli: antes la cuenta estaba escrita otra vez aqui, y cambiarla en un
    // sitio dejaba al boton entregando la vieja.
    ...Object.fromEntries([...METODOS_BUTTONS].map(id => [id, handleMetodosButton])),
    ...Object.fromEntries([...COPY_BOTONES].map(id => [id, handleCopiarButton])),
};

async function handleButton(interaction) {
    // Hard stop — should not be reachable thanks to markInteraction in main.js,
    // but this is the final safety net before any response attempt.
    if (interaction.replied || interaction.deferred) return;

    const isSeg    = interaction.customId.startsWith('seg_');
    const isAli    = interaction.customId.startsWith('ali_');
    const isCompra = /^compra_(ok|no|desc|tax|cambiar):/.test(interaction.customId);
    const isPromo  = /^prm_(buy|pub|no|adm|ok):/.test(interaction.customId);
    const isRebaja = /^rbj_(buy|pub|no|adm|ok):/.test(interaction.customId);
    const isCg     = interaction.customId.startsWith('cg_');
    const isReview = interaction.customId.startsWith('review_rate:');
    const isStar   = interaction.customId.startsWith('review_star:');
    const isComment = interaction.customId.startsWith('review_comment:');
    const isFrase  = interaction.customId.startsWith('review_frase:');
    // Paging of the /groups license listing. Its message is ephemeral and
    // owner-only, and the handler re-checks the owner itself — the customId
    // carries the page number and nothing else, so a forged one can only ask
    // for a different page of a list its clicker was already allowed to see.
    const isGroupList = interaction.customId.startsWith('gl_groups:');
    // Botones de los avisos de suplantación (el handler comprueba que sea owner).
    const isSup = interaction.customId.startsWith('sup_');
    const fn = isSup ? require('../utils/suplantacion').alBoton
        : isSeg ? handleSeguidoresButton
        : isAli ? handleAlianzaButton
        : isCompra ? handleCompraButton
        : isPromo ? handlePromocionButton
        : isRebaja ? handleRebajaButton
        : isCg ? handleCheckGroupButton
        : isReview ? onReviewRate
        : isStar ? onReviewStar
        : isComment ? onReviewComment
        : isFrase ? onReviewFrase
        : isGroupList ? handleGroupsPageButton
        : HANDLERS[interaction.customId];
    if (!fn) return;

    try {
        if (!await guardButton(interaction)) return;
        await fn(interaction);
    } catch (err) {
        // Suppress expected Discord lifecycle errors silently
        if (isGone(err)) return;
        console.error(`[button:${interaction.customId}] Unhandled error:`, err);
        await safeReply(interaction, { content: '❌ Ocurrió un error. Intenta de nuevo.', ephemeral: true });
    }
}

module.exports = { handleButton, clearTimers, startAutoClose };
