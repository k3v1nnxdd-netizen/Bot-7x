'use strict';

const crypto = require('crypto');
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const config = require('../config');
const { safeReply, safeEditReply, safeDeferReply, safeDeferUpdate, safeShowModal } = require('../utils/safe');
const { isLocked, lock } = require('../utils/spam');
const { esAdminDeInteraccion } = require('../utils/permisos');
const tickets = require('../utils/tickets');
const pendientes = require('../utils/pedidosPendientes');
const apartados = require('../utils/apartadosTicket');
const communityStatus = require('../utils/communityStatus');
const roblox = require('../src/roblox/client');
const v2 = require('../utils/panelV2');
const ofertas = require('../utils/ofertas');
const panel = require('../utils/ofertaPanel');
const compra = require('./compraFlow');

// ── /promocion ────────────────────────────────────────────────────────────────
//
//   crear     → vista previa privada → Publicar. Nada sale al canal (ni una
//               mención) hasta que el owner ve exactamente lo que va a salir.
//   lista     → las activas y las últimas, con ventas, apartadas e ingresos.
//   extender  → más tiempo a una activa.
//   terminar  → cerrarla antes de hora.
//
// La compra reutiliza el camino de siempre (handlers/compraFlow.js): misma
// confirmación de cuenta, mismos tickets y mismas etiquetas, así que el
// registro de pedidos, el ranking y las reseñas funcionan igual.

const fmt = n => Number(n).toLocaleString('es-MX');
const s = n => (n === 1 ? '' : 's');
const E = panel.E;

const BORRADOR_TTL_MS = 15 * 60_000;
const IMAGEN_MAX = 8 * 1024 * 1024;
const IMAGEN_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

const borradores = new Map();   // token -> { datos, imagen, canalId, userId, expira }

async function handlePromocion(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'crear') return onCrear(interaction);
    if (sub === 'lista') return onLista(interaction);
    if (sub === 'extender') return onExtender(interaction);
    if (sub === 'terminar') return onTerminar(interaction);
}

// ── crear ─────────────────────────────────────────────────────────────────────

async function onCrear(interaction) {
    // La imagen se descarga y puede pasar de los 3 segundos.
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;
    const error = texto => safeEditReply(interaction, { content: `❌ ${texto}` });

    const op = interaction.options;
    const robux = op.getInteger('robux');
    const precio = op.getInteger('precio');
    const entrega = op.getString('entrega');

    const duracion = ofertas.parseDuracion(op.getString('duracion'));
    const errDur = ofertas.errorDuracion(duracion);
    if (errDur) return error(errDur);

    const n = ofertas.normalDe(entrega, robux);
    if (!n.ok) return error(n.error);
    // Un "descuento" más caro que el precio normal no es un descuento.
    if (precio >= n.normal) {
        return error(`**${fmt(robux)} Robux** por ${ofertas.ENTREGAS[entrega].label} cuestan normalmente **$${fmt(n.normal)} MXN**: ` +
            `a $${fmt(precio)} no es una promoción. Pon un precio menor.`);
    }

    const elegido = op.getChannel('canal');
    const canal = elegido ? await interaction.client.channels.fetch(elegido.id).catch(() => null) : interaction.channel;
    if (typeof canal?.send !== 'function') return error('No puedo escribir en ese canal.');

    const rol = op.getRole('mencion');
    const limite = op.getInteger('limite');
    const stock = op.getInteger('stock');
    if (stock !== null && stock < limite) {
        return error(`El total de plazas (**${stock}**) no puede ser menor que el límite por usuario (**${limite}**).`);
    }

    const adjunto = op.getAttachment('imagen');
    let imagen = null;
    if (adjunto) {
        const r = await descargarImagen(adjunto);
        if (!r.ok) return error(r.error);
        imagen = r;
    }

    const datos = {
        nombre: (op.getString('nombre') ?? '').trim().replace(/\s+/g, ' ') || 'Promoción especial',
        robux, precio, entrega, limite, stock, duracion,
        normal: n.normal,
        mencion: !rol ? null : rol.id === interaction.guild?.id ? 'everyone' : rol.id,
        creadaPor: interaction.user.id,
    };

    limpiarBorradores();
    const token = crypto.randomBytes(8).toString('hex');
    borradores.set(token, { datos, imagen, canalId: canal.id, userId: interaction.user.id, expira: Date.now() + BORRADOR_TTL_MS });

    await safeEditReply(interaction, vistaPrevia(token, datos, imagen, canal.id));
}

async function descargarImagen(adjunto, fetchFn = global.fetch) {
    const ext = IMAGEN_EXT[String(adjunto.contentType ?? '').split(';')[0]];
    if (!ext) return { ok: false, error: 'La imagen tiene que ser PNG, JPG, GIF o WEBP.' };
    if (adjunto.size > IMAGEN_MAX) return { ok: false, error: 'La imagen pesa más de **8 MB**.' };
    try {
        const res = await fetchFn(adjunto.url, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return { ok: true, buffer: Buffer.from(await res.arrayBuffer()), ext };
    } catch (err) {
        console.warn('[promocion] No se pudo descargar la imagen:', err.message);
        return { ok: false, error: 'No se pudo descargar la imagen. Inténtalo de nuevo.' };
    }
}

// La promoción tal cual saldría, con el botón apagado, y debajo el resumen para
// el owner con Publicar / Descartar.
function vistaPrevia(token, datos, imagen, canalId, ahora = Date.now()) {
    const muestra = { ...datos, id: '0', fin: ahora + datos.duracion, cerrada: null, reservas: {}, ventas: [] };
    const nombreImg = imagen ? `promo-previa.${imagen.ext}` : null;
    const { ahorro, pct } = panel.ahorroDe(datos);
    const por1k = Math.round((datos.precio / datos.robux) * 1000);

    const avisos = [];
    if (!apartados.disponible(ofertas.ENTREGAS[datos.entrega].apartado)) {
        avisos.push(`${E.alert} Ese apartado está **desactivado** con \`/ticketactive\`: nadie podrá comprar hasta que lo actives.`);
    }
    if (datos.stock === null) {
        avisos.push(`${E.alert} Sin total de plazas: el único tope es ${datos.limite} por usuario. Con la opción \`stock\` pones un máximo.`);
    }

    const resumen = v2.tarjeta({
        color: 0xFFA500,
        texto: [
            '## 👁️ Vista previa',
            `Así se publicará en <#${canalId}>${datos.mencion ? `, mencionando a ${datos.mencion === 'everyone' ? '**@everyone**' : `<@&${datos.mencion}>`}` : ', sin mencionar a nadie'}.`,
            '',
            `${E.point} Descuento de **$${fmt(ahorro)} MXN** (${pct}%) por venta · te queda a **$${fmt(por1k)} MXN** por 1,000`,
            `${E.point} Ingreso máximo: ${datos.stock === null ? 'sin tope' : `**$${fmt(datos.stock * datos.precio)} MXN** (${fmt(datos.stock)} ventas)`}`,
            ...(avisos.length ? ['', ...avisos] : []),
        ].join('\n'),
        filas: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`prm_pub:${token}`).setLabel('Publicar').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`prm_no:${token}`).setLabel('Descartar').setStyle(ButtonStyle.Secondary),
        )],
    });

    return {
        flags: MessageFlags.IsComponentsV2,
        components: [panel.buildContainer(muestra, { ahora, muestra: true, imagen: nombreImg }), resumen],
        ...(imagen ? { files: [{ attachment: imagen.buffer, name: nombreImg }] } : {}),
        content: null,
        embeds: [],
        allowedMentions: { parse: [] },
    };
}

function limpiarBorradores(ahora = Date.now()) {
    for (const [t, b] of borradores) if (ahora > b.expira) borradores.delete(t);
}

// Una tarjeta en el sitio de la vista previa. attachments: [] quita la imagen.
const cerrarPrevia = (interaction, texto, color = 0x2B2D31) => safeEditReply(interaction, {
    ...v2.tarjetaPayload({ color, texto }), content: null, embeds: [], attachments: [],
});

async function onPublicar(interaction, token) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso.', ephemeral: true });
    }
    if (!await safeDeferUpdate(interaction)) return;

    limpiarBorradores();
    const b = borradores.get(token);
    // Se saca antes de publicar: dos clics no publican dos veces.
    borradores.delete(token);
    if (!b || b.userId !== interaction.user.id) {
        return cerrarPrevia(interaction, `${E.alert} **Esta vista previa caducó.** Usa \`/promocion crear\` otra vez.`);
    }

    const canal = await interaction.client.channels.fetch(b.canalId).catch(() => null);
    const o = ofertas.crear(b.datos);
    try {
        if (b.imagen) {
            const nombre = panel.guardarImagen(o.id, b.imagen.buffer, b.imagen.ext);
            ofertas.cambiar(o.id, x => { x.imagen = nombre; });
        }
        const msg = await panel.publicar(canal, ofertas.obtener(o.id));
        await cerrarPrevia(interaction,
            `## ✅ Promoción publicada\n**#${o.id} · ${o.nombre}** en <#${canal.id}> · ${msg.url ?? ''}\n` +
            `-# Termina <t:${Math.floor(o.fin / 1000)}:R>. Usa \`/promocion lista\`, \`extender\` o \`terminar\` para gestionarla.`, 0x57F287);
    } catch (err) {
        // Sin mensaje no hay promoción: no puede quedar una viva e invisible.
        ofertas.borrar(o.id);
        console.error('[promocion] No se pudo publicar:', err);
        return cerrarPrevia(interaction, `❌ No se pudo publicar en ese canal: ${err.message}`);
    }

    await panel.registrar(interaction.client,
        `🏷️ **Promoción creada** #${o.id} · ${o.nombre} · ${fmt(o.robux)} Robux por $${fmt(o.precio)} MXN (normal $${fmt(o.normal)}) · ` +
        `${ofertas.ENTREGAS[o.entrega].label} · ${o.limite} por usuario${o.stock === null ? '' : ` · ${o.stock} plazas`} · ` +
        `hasta <t:${Math.floor(o.fin / 1000)}:f> · por <@${interaction.user.id}>`);
}

async function onDescartar(interaction, token) {
    if (!await safeDeferUpdate(interaction)) return;
    if (borradores.get(token)?.userId === interaction.user.id) borradores.delete(token);
    await cerrarPrevia(interaction, 'Promoción descartada. No se publicó nada.');
}

// ── lista / extender / terminar ───────────────────────────────────────────────

function buildLista(ahora = Date.now()) {
    const todas = ofertas.todas();
    const vivas = todas.filter(o => ofertas.activa(o, ahora));
    const pasadas = todas.filter(o => !ofertas.activa(o, ahora)).slice(0, 5);

    const linea = o => {
        const ap = Object.keys(o.reservas).length;
        return [
            `**#${o.id} · ${o.nombre}** — ${fmt(o.robux)} Robux por $${fmt(o.precio)} MXN`,
            `${E.point} ${ofertas.ENTREGAS[o.entrega].label} · ${o.limite} por usuario · ` +
                (ofertas.activa(o, ahora) ? `termina <t:${Math.floor(o.fin / 1000)}:R>` : `terminó <t:${Math.floor((o.cerrada ?? o.fin) / 1000)}:R>`),
            `${E.point} **${o.ventas.length}**${o.stock === null ? '' : `/${o.stock}`} venta${s(o.ventas.length)} · ${ap} apartada${s(ap)} en tickets · **$${fmt(o.ventas.length * o.precio)} MXN**`,
        ].join('\n');
    };

    return [
        '## 🏷️ Promociones',
        vivas.length ? `### Activas\n${vivas.map(linea).join('\n\n')}` : 'No hay promociones activas.',
        ...(pasadas.length ? ['', `### Últimas terminadas\n${pasadas.map(linea).join('\n\n')}`] : []),
    ].join('\n').slice(0, 3900);
}

async function onLista(interaction) {
    return safeReply(interaction, { ...v2.tarjetaPayload({ color: 0x2B2D31, texto: buildLista() }), ephemeral: true });
}

// La promoción elegida en el autocompletado, si está activa. null si ya avisó.
async function activaElegida(interaction) {
    const o = ofertas.obtener(interaction.options.getString('promocion'));
    if (ofertas.activa(o)) return o;
    await safeReply(interaction, { content: '❌ Esa promoción no existe o ya terminó. Mírala en `/promocion lista`.', ephemeral: true });
    return null;
}

async function onExtender(interaction) {
    const ms = ofertas.parseDuracion(interaction.options.getString('tiempo'));
    if (ms === null) return safeReply(interaction, { content: `❌ ${ofertas.errorDuracion(null)}`, ephemeral: true });
    const o = await activaElegida(interaction);
    if (!o) return;
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;
    if (!ofertas.extender(o.id, ms)) {
        return safeEditReply(interaction, { content: '❌ No se pudo extender: ya terminó o pasaría de 90 días desde hoy.' });
    }
    const fin = Math.floor(ofertas.obtener(o.id).fin / 1000);
    await panel.actualizar(interaction.client, o.id);
    await panel.registrar(interaction.client, `⏱️ **Promoción extendida** #${o.id} · ${o.nombre} · ahora hasta <t:${fin}:f> · por <@${interaction.user.id}>`);
    return safeEditReply(interaction, { content: `✅ **${o.nombre}** ahora termina <t:${fin}:F> (<t:${fin}:R>).` });
}

async function onTerminar(interaction) {
    const o = await activaElegida(interaction);
    if (!o) return;
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;
    await panel.terminar(interaction.client, o.id, 'owner', interaction.user.id);
    const ap = Object.keys(ofertas.obtener(o.id).reservas).length;
    return safeEditReply(interaction, {
        content: `✅ **${o.nombre}** terminada.` + (ap ? ` Queda${ap === 1 ? '' : 'n'} **${ap}** ticket${s(ap)} abierto${s(ap)} con ese precio.` : ''),
    });
}

async function handlePromocionAutocomplete(interaction) {
    if (!esAdminDeInteraccion(interaction)) return interaction.respond([]).catch(() => {});
    const q = interaction.options.getFocused().trim().toLowerCase();
    const opciones = ofertas.todas()
        .filter(o => ofertas.activa(o) && `${o.id} ${o.nombre}`.toLowerCase().includes(q))
        .slice(0, 25)
        .map(o => ({ name: `#${o.id} · ${o.nombre} · ${fmt(o.robux)} por $${fmt(o.precio)}`.slice(0, 100), value: o.id }));
    return interaction.respond(opciones).catch(() => {});
}

// ── La compra ─────────────────────────────────────────────────────────────────

// Por qué esa persona no puede comprarla ahora, o null si puede.
async function impedimento(interaction, o) {
    const r = ofertas.puedeComprar(o, interaction.user.id);
    if (!r.ok) return ofertas.mensajeNoPuede(o, r.motivo);

    const { apartado, label } = ofertas.ENTREGAS[o.entrega];
    if (!apartados.disponible(apartado)) {
        return apartados.mensajeNoDisponible(label, apartados.estado(apartado).razon, apartados.disponible('otra_cosa'));
    }
    if (await tickets.hasActiveTicket(interaction.guild, interaction.user.id)) {
        return '❌ Ya tienes un ticket abierto. Cierra el anterior antes de crear otro.';
    }
    return null;
}

function buildModal(o) {
    return new ModalBuilder()
        .setCustomId(`prm_modal:${o.id}`)
        .setTitle(`${fmt(o.robux)} Robux por $${fmt(o.precio)} MXN`.slice(0, 45))
        .addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId('usuario_roblox')
                .setLabel('Usuario de Roblox')
                .setPlaceholder('Tu usuario, no tu nombre visible')
                .setStyle(TextInputStyle.Short)
                .setMaxLength(20)
                .setRequired(true),
        ));
}

async function onComprar(interaction, id) {
    const o = ofertas.obtener(id);
    const no = await impedimento(interaction, o);
    if (no) return safeReply(interaction, { content: no, ephemeral: true });
    const ok = await safeShowModal(interaction, buildModal(o));
    if (!ok) await safeReply(interaction, { content: '❌ No se pudo abrir el formulario. Intenta de nuevo.', ephemeral: true });
}

async function handlePromocionModal(interaction) {
    if (interaction.replied || interaction.deferred) return;
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;

    const userId = interaction.user.id;
    if (isLocked(`modal:${userId}`)) {
        return safeEditReply(interaction, { content: '⏳ Espera un momento antes de intentar de nuevo.' });
    }
    lock(`modal:${userId}`, config.TIMEOUTS.LOCK_MS);

    const o = ofertas.obtener(interaction.customId.split(':')[1]);
    const no = await impedimento(interaction, o);
    if (no) return safeEditReply(interaction, { content: no });

    const escrito = (interaction.fields.getTextInputValue('usuario_roblox') ?? '').trim();
    if (!escrito) return safeEditReply(interaction, { content: '❌ Escribe tu usuario de Roblox.' });

    let usuario;
    try {
        usuario = await roblox.getUserByUsername(escrito);
    } catch (err) {
        const noExiste = err?.message === 'not_found' || err?.response?.status === 404;
        return safeEditReply(interaction, {
            content: noExiste
                ? `${E.alert} No existe ningún usuario de Roblox llamado **${escrito}**. Revisa cómo se escribe —es tu usuario, no tu nombre visible— y vuelve a intentarlo.`
                : `${E.alert} No se pudo consultar Roblox ahora mismo. Inténtalo en un momento.`,
        });
    }

    // Lo que se entrega sale de la forma de entrega; lo que se PAGA, de la
    // promoción. Si la tabla cambió y esa cantidad ya no se vende, no se abre.
    const n = ofertas.normalDe(o.entrega, o.robux);
    if (!n.ok) return safeEditReply(interaction, { content: '❌ Esta promoción no está disponible ahora mismo. Avisa al staff.' });

    const [foto, comunidades] = await Promise.all([
        roblox.getHeadshot(usuario.id).catch(() => null),
        o.entrega === 'comunidad' ? communityStatus.buildCommunitySummary(interaction.client, usuario.name) : null,
    ]);

    const pedido = {
        tipo: o.entrega,
        robloxUserId: String(usuario.id),
        robloxName: usuario.name,
        displayName: usuario.displayName || usuario.name,
        foto,
        ...n.datos,
        precio: o.precio,
        redondeado: false,
        cuponCodigo: null,
        comunidadesTexto: comunidades?.texto ?? '',
        comunidades: (comunidades?.comunidades ?? []).map(c => ({ clave: c.clave, estado: c.estado })),
        promo: { id: o.id, nombre: o.nombre, normal: o.normal },
    };

    const token = pendientes.guardar(userId, pedido);
    await compra.mostrarConfirmacion(interaction, token, pedido);
}

// ── Botones ───────────────────────────────────────────────────────────────────

async function handlePromocionButton(interaction) {
    const [accion, arg] = interaction.customId.split(':');
    if (accion === 'prm_buy') return onComprar(interaction, arg);
    if (accion === 'prm_pub') return onPublicar(interaction, arg);
    if (accion === 'prm_no') return onDescartar(interaction, arg);
}

module.exports = {
    handlePromocion, handlePromocionAutocomplete, handlePromocionButton, handlePromocionModal,
    __test: { borradores, vistaPrevia, buildLista, buildModal, descargarImagen },
};
