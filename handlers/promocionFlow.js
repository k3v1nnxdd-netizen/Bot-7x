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
    if (sub === 'gestionar') return onGestionar(interaction);
    if (sub === 'pausar' || sub === 'reanudar') return onPausarReanudar(interaction, sub);
    if (sub === 'terminar' || sub === 'quitar') return onPedirConfirmacion(interaction, sub);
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
            `${E.point} ${ofertas.ENTREGAS[o.entrega].label} · ${o.limite} por usuario · ${estadoTexto(o, ahora)}`,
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

// ── Gestión: pausar, reanudar, terminar, quitar ───────────────────────────────
//
// Pausar y reanudar son al momento: se deshacen solos. Terminar y quitar piden
// confirmación, porque no tienen vuelta atrás.
//
// Nada de esto toca a quien ya tiene un ticket abierto con la promoción: ese
// precio se le respetó al abrirlo y se puede pagar igual.

// Qué promociones tienen sentido para cada acción (autocompletado y comprobación).
const PUEDE = {
    extender:  o => ofertas.activa(o),
    terminar:  o => ofertas.activa(o),
    pausar:    o => ofertas.activa(o) && !o.pausada,
    reanudar:  o => ofertas.activa(o) && Boolean(o.pausada),
    quitar:    o => Boolean(o) && !o.quitada,
    gestionar: o => Boolean(o) && !o.quitada,
};

const NO_PUEDE = {
    extender:  'ya terminó',
    terminar:  'ya terminó',
    pausar:    'ya está en pausa o terminó',
    reanudar:  'no está en pausa o ya terminó',
    quitar:    'ya se quitó',
    gestionar: 'ya se quitó',
};

const seg = ms => Math.floor(ms / 1000);

function estadoTexto(o, ahora = Date.now()) {
    if (o.quitada) return `🗑️ **Retirada** <t:${seg(o.quitada)}:R>`;
    if (!ofertas.activa(o, ahora)) {
        return `⏹️ **Terminada** <t:${seg(o.cerrada ?? o.fin)}:R> · ${panel.MOTIVOS[o.motivo ?? 'tiempo'] ?? o.motivo}`;
    }
    if (o.pausada) return `⏸️ **En pausa** desde <t:${seg(o.pausada)}:R> · termina <t:${seg(o.fin)}:R>`;
    return `🟢 **Activa** · termina <t:${seg(o.fin)}:R>`;
}

// La promoción elegida, si se le puede hacer esa acción. null si ya avisó.
async function elegida(interaction, accion) {
    const id = interaction.options.getString('promocion');
    const o = ofertas.obtener(id);
    if (PUEDE[accion](o)) return o;
    await safeReply(interaction, {
        content: o
            ? `❌ **#${o.id} · ${o.nombre}** ${NO_PUEDE[accion]}. Mírala en \`/promocion lista\`.`
            : '❌ Esa promoción no existe. Elígela de la lista que aparece al escribir.',
        ephemeral: true,
    });
    return null;
}

const boton = (id, label, emoji, estilo) =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(estilo);

// El panel de una promoción: cómo va y qué se le puede hacer. `aviso` es el
// resultado de lo último que se pulsó.
function buildGestion(o, aviso = null, ahora = Date.now()) {
    const ap = Object.keys(o.reservas).length;
    const viva = ofertas.activa(o, ahora);
    const texto = [
        `## 🏷️ #${o.id} · ${o.nombre}`,
        `**${fmt(o.robux)} Robux por $${fmt(o.precio)} MXN** · normal ~~$${fmt(o.normal)}~~ · ${ofertas.ENTREGAS[o.entrega].label}`,
        '',
        `${E.point} **Estado:** ${estadoTexto(o, ahora)}`,
        `${E.point} **Ventas:** ${o.ventas.length}${o.stock === null ? '' : `/${o.stock}`} · **${ap}** apartada${s(ap)} en tickets · **$${fmt(o.ventas.length * o.precio)} MXN**`,
        `${E.point} **Límite:** ${o.limite} compra${s(o.limite)} por usuario`,
        ...(o.canalId && !o.quitada ? [`${E.point} **Publicada en:** <#${o.canalId}>`] : []),
        ...(aviso ? ['', aviso] : []),
    ].join('\n');

    const botones = [];
    if (viva) {
        botones.push(o.pausada
            ? boton(`prm_adm:reanudar:${o.id}`, 'Reanudar', '▶️', ButtonStyle.Success)
            : boton(`prm_adm:pausar:${o.id}`, 'Pausar', '⏸️', ButtonStyle.Secondary));
        botones.push(boton(`prm_adm:terminar:${o.id}`, 'Terminar', '⏹️', ButtonStyle.Danger));
    }
    if (!o.quitada) botones.push(boton(`prm_adm:quitar:${o.id}`, 'Quitar', '🗑️', ButtonStyle.Danger));
    if (o.canalId && o.mensajeId && !o.quitada) {
        botones.push(new ButtonBuilder().setLabel('Ver publicación').setStyle(ButtonStyle.Link)
            .setURL(`https://discord.com/channels/${config.GUILD_ID}/${o.canalId}/${o.mensajeId}`));
    }

    return v2.tarjetaPayload({
        color: o.quitada || !viva ? 0x2B2D31 : o.pausada ? 0xFEE75C : 0x57F287,
        texto,
        pie: viva ? 'Para darle más tiempo: /promocion extender' : null,
        filas: botones.length ? [new ActionRowBuilder().addComponents(botones)] : [],
    });
}

function buildConfirmar(o, accion) {
    const ap = Object.keys(o.reservas).length;
    const viva = ofertas.activa(o);
    const tickets = ap
        ? `Los **${ap}** ticket${s(ap)} abierto${s(ap)} con esta promoción conservan su precio y se pueden pagar.`
        : 'No hay tickets abiertos con esta promoción.';
    const texto = accion === 'terminar'
        ? [
            '## ⏹️ ¿Terminar esta promoción?',
            `**#${o.id} · ${o.nombre}** · ${fmt(o.robux)} Robux por $${fmt(o.precio)} MXN`,
            '',
            `${E.point} Nadie más podrá comprarla. La publicación se queda en el canal, marcada como **terminada**.`,
            `${E.point} ${tickets}`,
            '',
            '-# No se puede deshacer. Si solo quieres detener las compras un rato, usa **Pausar**.',
        ]
        : [
            '## 🗑️ ¿Quitar esta promoción?',
            `**#${o.id} · ${o.nombre}** · ${fmt(o.robux)} Robux por $${fmt(o.precio)} MXN`,
            '',
            `${E.point} Se **borra la publicación** del canal${viva ? ' y nadie más podrá comprarla' : ''}.`,
            `${E.point} ${tickets}`,
            `${E.point} Sus ventas siguen en \`/promocion lista\`.`,
            '',
            '-# No se puede deshacer.',
        ];
    return v2.tarjetaPayload({
        color: 0xED4245,
        texto: texto.join('\n'),
        filas: [new ActionRowBuilder().addComponents(
            boton(`prm_ok:${accion}:${o.id}`, accion === 'terminar' ? 'Sí, terminarla' : 'Sí, quitarla', accion === 'terminar' ? '⏹️' : '🗑️', ButtonStyle.Danger),
            boton(`prm_adm:ver:${o.id}`, 'Volver', '↩️', ButtonStyle.Secondary),
        )],
    });
}

// Hace la acción y devuelve la línea con el resultado.
async function ejecutar(client, accion, id, userId) {
    const o = ofertas.obtener(id);
    const ap = Object.keys(o?.reservas ?? {}).length;
    const conTickets = ap ? ` Queda${ap === 1 ? '' : 'n'} **${ap}** ticket${s(ap)} abierto${s(ap)} con ese precio.` : '';
    if (accion === 'pausar') {
        return await panel.pausar(client, id, userId)
            ? '⏸️ **Promoción pausada.** Nadie puede comprarla hasta que la reanudes. El tiempo sigue corriendo.'
            : `❌ No se pudo pausar: ${NO_PUEDE.pausar}.`;
    }
    if (accion === 'reanudar') {
        return await panel.reanudar(client, id, userId)
            ? '▶️ **Promoción reanudada.** Ya se puede comprar otra vez.'
            : `❌ No se pudo reanudar: ${NO_PUEDE.reanudar}.`;
    }
    if (accion === 'terminar') {
        return await panel.terminar(client, id, 'owner', userId)
            ? `⏹️ **Promoción terminada.**${conTickets}`
            : `❌ No se pudo terminar: ${NO_PUEDE.terminar}.`;
    }
    if (accion === 'quitar') {
        const r = await panel.quitar(client, id, userId);
        if (!r.ok) return `❌ No se pudo quitar: ${NO_PUEDE.quitar}.`;
        return r.borrada
            ? `🗑️ **Promoción quitada** y su publicación borrada.${conTickets}`
            : `🗑️ **Promoción quitada.** No pude borrar la publicación (¿me falta permiso en ese canal?): quedó marcada como terminada.${conTickets}`;
    }
    return null;
}

async function onExtender(interaction) {
    const ms = ofertas.parseDuracion(interaction.options.getString('tiempo'));
    if (ms === null) return safeReply(interaction, { content: `❌ ${ofertas.errorDuracion(null)}`, ephemeral: true });
    const o = await elegida(interaction, 'extender');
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

async function onGestionar(interaction) {
    const o = await elegida(interaction, 'gestionar');
    if (o) await safeReply(interaction, { ...buildGestion(o), ephemeral: true });
}

async function onPausarReanudar(interaction, accion) {
    const o = await elegida(interaction, accion);
    if (!o) return;
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;
    const aviso = await ejecutar(interaction.client, accion, o.id, interaction.user.id);
    await safeEditReply(interaction, buildGestion(ofertas.obtener(o.id), aviso));
}

async function onPedirConfirmacion(interaction, accion) {
    const o = await elegida(interaction, accion);
    if (o) await safeReply(interaction, { ...buildConfirmar(o, accion), ephemeral: true });
}

// Los botones del panel (prm_adm) y de la confirmación (prm_ok).
async function onBotonGestion(interaction, confirmado, accion, id) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para gestionar promociones.', ephemeral: true });
    }
    if (!await safeDeferUpdate(interaction)) return;

    const o = ofertas.obtener(id);
    if (!o) return safeEditReply(interaction, v2.tarjetaPayload({ color: 0x2B2D31, texto: '❌ Esa promoción ya no existe.' }));
    if (accion === 'ver') return safeEditReply(interaction, buildGestion(o));
    if (!PUEDE[accion]?.(o)) {
        return safeEditReply(interaction, buildGestion(o, `❌ No se puede: ${NO_PUEDE[accion] ?? 'acción desconocida'}.`));
    }
    if (!confirmado && (accion === 'terminar' || accion === 'quitar')) {
        return safeEditReply(interaction, buildConfirmar(o, accion));
    }
    const aviso = await ejecutar(interaction.client, accion, id, interaction.user.id);
    return safeEditReply(interaction, buildGestion(ofertas.obtener(id), aviso));
}

async function handlePromocionAutocomplete(interaction) {
    if (!esAdminDeInteraccion(interaction)) return interaction.respond([]).catch(() => {});
    const puede = PUEDE[interaction.options.getSubcommand(false)] ?? PUEDE.gestionar;
    const q = interaction.options.getFocused().trim().toLowerCase();
    const icono = o => (o.quitada ? '🗑️' : !ofertas.activa(o) ? '⏹️' : o.pausada ? '⏸️' : '🟢');
    const opciones = ofertas.todas()
        .filter(o => puede(o) && `${o.id} ${o.nombre}`.toLowerCase().includes(q))
        .slice(0, 25)
        .map(o => ({ name: `${icono(o)} #${o.id} · ${o.nombre} · ${fmt(o.robux)} por $${fmt(o.precio)}`.slice(0, 100), value: o.id }));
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
    const [accion, arg, id] = interaction.customId.split(':');
    if (accion === 'prm_adm' || accion === 'prm_ok') return onBotonGestion(interaction, accion === 'prm_ok', arg, id);
    if (accion === 'prm_buy') return onComprar(interaction, arg);
    if (accion === 'prm_pub') return onPublicar(interaction, arg);
    if (accion === 'prm_no') return onDescartar(interaction, arg);
}

module.exports = {
    handlePromocion, handlePromocionAutocomplete, handlePromocionButton, handlePromocionModal, descargarImagen,
    __test: { borradores, vistaPrevia, buildLista, buildModal, descargarImagen, buildGestion, buildConfirmar, PUEDE },
};
