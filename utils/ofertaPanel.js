'use strict';

const fs = require('fs');
const path = require('path');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const config = require('../config');
const { dataPath } = require('./dataDir');
const v2 = require('./panelV2');
const ofertas = require('./ofertas');
const logCanales = require('./logCanales');

// ── La tarjeta de una promoción ───────────────────────────────────────────────
// Una por promoción, siempre al día: las plazas que quedan, el tiempo y el
// botón. Al terminar, la MISMA tarjeta pasa a decirlo y su botón se apaga: no
// se borra, para que quien la vio sepa qué pasó.

const COLOR_ACTIVA = 0x57F287;
const COLOR_PAUSA = 0xFEE75C;
const COLOR_FIN = 0x2B2D31;
const DIR_IMAGENES = dataPath('ofertas');
const REVISION_MS = 30_000;

const E = {
    shop:  '<a:shop:1190502129748676650>',
    robux: '<a:robuxxx:1510070809366892604>',
    money: '<:money:1544123920897019906>',
    point: '<:point:1501212595464700104>',
    alert: '<:alert:1501220021035204658>',
    down:  '<:down:1547141212530679899>',
};

const fmt = n => Number(n).toLocaleString('es-MX');
const seg = ms => Math.floor(ms / 1000);
const s = n => (n === 1 ? '' : 's');

function ahorroDe(o) {
    const ahorro = o.normal - o.precio;
    return { ahorro, pct: Math.round((ahorro / o.normal) * 100) };
}

const textoMencion = o => (!o.mencion ? null : o.mencion === 'everyone' ? '@everyone' : `<@&${o.mencion}>`);

// Lo que cada forma de entrega le pide al cliente, dicho antes de comprar.
function lineaRequisito(entrega) {
    if (entrega === 'comunidad') {
        return `${E.alert} Tienes que cumplir los días en una de nuestras comunidades. Revísalo en <#${config.CHANNELS.CHECKGROUP}>.`;
    }
    if (entrega === 'gamepass') {
        return `${E.alert} Creas un gamepass por el valor que te indicamos en el ticket y te llegan los Robux completos.`;
    }
    return `${E.alert} Tu cuenta de Roblox debe estar **verificada** y poder recibir Robux (si no puede, no hay reembolso). Sujeto a stock.`;
}

const MOTIVOS = { tiempo: 'Se acabó el tiempo', agotada: 'Se agotó', owner: 'Finalizada', quitada: 'Retirada' };

function buildTexto(o, ahora = Date.now()) {
    const { ahorro, pct } = ahorroDe(o);
    const titulo = [
        `# ${E.shop} ${o.nombre}`,
        `## ${E.robux} ${fmt(o.robux)} Robux por $${fmt(o.precio)} MXN`,
        `${E.money} Precio normal ~~$${fmt(o.normal)} MXN~~ · ahorras **$${fmt(ahorro)} MXN** (**${pct}%**)`,
    ];

    if (!ofertas.activa(o, ahora)) {
        const motivo = o.motivo ?? 'tiempo';
        return [
            ...titulo,
            '',
            `### ${E.down} Promoción terminada`,
            `${MOTIVOS[motivo] ?? MOTIVOS.owner} <t:${seg(o.cerrada ?? o.fin)}:R>. ¡Gracias a todos los que compraron!`,
        ].join('\n');
    }

    const libres = ofertas.libres(o);
    return [
        ...titulo,
        '',
        `### ${E.point} Detalles`,
        `${E.point} **Entrega:** ${ofertas.ENTREGAS[o.entrega].label}`,
        `${E.point} **Límite:** ${o.limite} compra${s(o.limite)} por usuario`,
        `${E.point} **Termina:** <t:${seg(o.fin)}:F> (<t:${seg(o.fin)}:R>)`,
        ...(libres === null ? [] : [`${E.point} **Disponibles:** ${fmt(libres)} de ${fmt(o.stock)}`]),
        '',
        lineaRequisito(o.entrega),
        '',
        o.pausada
            ? `⏸️ **Promoción en pausa.** Las compras están detenidas por el momento: vuelve a intentarlo más tarde.`
            : 'Pulsa el botón, escribe tu usuario de Roblox y se abre tu ticket con este precio.',
    ].join('\n');
}

function buildRow(o, { ahora = Date.now(), muestra = false } = {}) {
    const boton = new ButtonBuilder().setCustomId(muestra ? 'prm_muestra' : `prm_buy:${o.id}`).setEmoji('🛒');
    if (!ofertas.activa(o, ahora)) {
        boton.setLabel('Promoción terminada').setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else if (o.pausada) {
        boton.setLabel('En pausa').setEmoji('⏸️').setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else if (ofertas.libres(o) === 0) {
        boton.setLabel('Agotada por ahora').setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else {
        boton.setLabel('Comprar promoción').setStyle(ButtonStyle.Success).setDisabled(muestra);
    }
    return new ActionRowBuilder().addComponents(boton);
}

function buildContainer(o, { ahora = Date.now(), muestra = false, imagen = null } = {}) {
    const viva = ofertas.activa(o, ahora);
    return v2.tarjeta({
        color: !viva ? COLOR_FIN : o.pausada ? COLOR_PAUSA : COLOR_ACTIVA,
        mencion: viva && !o.pausada ? textoMencion(o) : null,
        texto: buildTexto(o, ahora),
        imagen: imagen ? `attachment://${imagen}` : null,
        pie: '7x Community • Precio promocional: no se combina con cupones ni con el descuento de fidelidad',
        filas: [buildRow(o, { ahora, muestra })],
    });
}

// La imagen guardada, en la forma que espera panelV2. Va en disco y se vuelve a
// subir en cada edición: la URL de un adjunto de Discord caduca.
function bannerDe(o) {
    const ruta = o.imagen ? path.join(DIR_IMAGENES, o.imagen) : null;
    return { exists: Boolean(ruta && fs.existsSync(ruta)), path: ruta, name: o.imagen };
}

function guardarImagen(id, buffer, ext) {
    fs.mkdirSync(DIR_IMAGENES, { recursive: true });
    const nombre = `promo-${id}.${ext}`;
    fs.writeFileSync(path.join(DIR_IMAGENES, nombre), buffer);
    return nombre;
}

// ── Publicar y actualizar ─────────────────────────────────────────────────────

async function publicar(canal, o) {
    const banner = bannerDe(o);
    const msg = await canal.send({
        ...v2.payload(buildContainer(o, { imagen: banner.exists ? banner.name : null }), banner),
        allowedMentions: o.mencion === 'everyone' ? { parse: ['everyone'] }
            : o.mencion ? { parse: [], roles: [o.mencion] } : { parse: [] },
    });
    ofertas.cambiar(o.id, x => { x.canalId = canal.id; x.mensajeId = msg.id; });
    return msg;
}

// Las ediciones de una misma promoción van en fila: dos a la vez podrían
// terminar en desorden y dejar las plazas de antes.
const colas = new Map();

function actualizar(client, id) {
    const previa = colas.get(id) ?? Promise.resolve();
    const tarea = previa.then(() => editar(client, id)).catch(err =>
        console.warn(`[promocion] No se pudo actualizar la tarjeta ${id}:`, err.message));
    colas.set(id, tarea);
    tarea.finally(() => { if (colas.get(id) === tarea) colas.delete(id); });
    return tarea;
}

async function editar(client, id) {
    const o = ofertas.obtener(id);
    if (!o?.canalId || !o.mensajeId) return;
    const canal = client.channels.cache.get(o.canalId) ?? await client.channels.fetch(o.canalId).catch(() => null);
    const msg = await canal?.messages.fetch(o.mensajeId).catch(() => null);
    if (!msg) return;
    const banner = bannerDe(o);
    await msg.edit({
        ...v2.editPayload(buildContainer(o, { imagen: banner.exists ? banner.name : null }), banner),
        allowedMentions: { parse: [] },
    });
}

async function registrar(client, texto) {
    const guild = client?.guilds?.cache?.get(config.GUILD_ID);
    if (!guild) return;
    await logCanales.enviar(guild, 'promociones', { content: texto, allowedMentions: { parse: [] } }).catch(() => {});
}

// ── Vida de una promoción ─────────────────────────────────────────────────────

async function terminar(client, id, motivo, quien = null) {
    const ok = ofertas.cerrar(id, motivo);
    if (!ok) return false;
    await actualizar(client, id);
    const o = ofertas.obtener(id);
    if (!o) return true;
    await registrar(client,
        `🏁 **Promoción terminada** #${id} · ${o.nombre} · ${MOTIVOS[motivo] ?? motivo}${quien ? ` por <@${quien}>` : ''} · ` +
        `**${o.ventas.length}** venta${s(o.ventas.length)} · $${fmt(o.ventas.length * o.precio)} MXN`);
    return true;
}

async function pausar(client, id, quien) {
    if (!ofertas.pausar(id, quien)) return false;
    await actualizar(client, id);
    await registrar(client, `⏸️ **Promoción pausada** #${id} · ${ofertas.obtener(id).nombre} · por <@${quien}>`);
    return true;
}

async function reanudar(client, id, quien) {
    if (!ofertas.reanudar(id)) return false;
    await actualizar(client, id);
    await registrar(client, `▶️ **Promoción reanudada** #${id} · ${ofertas.obtener(id).nombre} · por <@${quien}>`);
    return true;
}

// Termina la promoción y BORRA su publicación. Si Discord no deja borrarla
// (sin permiso), por lo menos queda marcada como terminada.
async function quitar(client, id, quien) {
    const o = ofertas.obtener(id);
    if (!o || !ofertas.quitar(id)) return { ok: false };
    await colas.get(id)?.catch(() => {});

    let borrada = !(o.canalId && o.mensajeId);
    if (!borrada) {
        const canal = client.channels.cache.get(o.canalId) ?? await client.channels.fetch(o.canalId).catch(() => null);
        const msg = await canal?.messages?.fetch(o.mensajeId).catch(() => null);
        // Si ya no está (alguien la borró a mano), cuenta como borrada.
        borrada = msg ? await msg.delete().then(() => true).catch(() => false) : true;
    }

    if (borrada) {
        ofertas.cambiar(id, x => { x.mensajeId = null; });
        if (o.imagen) fs.rmSync(path.join(DIR_IMAGENES, o.imagen), { force: true });
    } else {
        await actualizar(client, id);
    }

    await registrar(client,
        `🗑️ **Promoción quitada** #${id} · ${o.nombre} · por <@${quien}> · ` +
        `${borrada ? 'publicación borrada' : 'no se pudo borrar la publicación: queda como terminada'} · ` +
        `**${o.ventas.length}** venta${s(o.ventas.length)} · $${fmt(o.ventas.length * o.precio)} MXN`);
    return { ok: true, borrada };
}

// Las que se pasaron de tiempo o vendieron todo.
async function revisar(client, ahora = Date.now()) {
    for (const o of ofertas.todas()) {
        if (o.cerrada) continue;
        if (ahora >= o.fin) await terminar(client, o.id, 'tiempo');
        else if (o.stock !== null && o.ventas.length >= o.stock) await terminar(client, o.id, 'agotada');
    }
}

// Pago confirmado en un ticket. Devuelve { id, nombre, userId } si era de una
// promoción. Nunca lanza: lo llama el registro del pedido.
async function alConfirmarPago(client, channelId) {
    const v = ofertas.confirmarCanal(channelId);
    if (!v) return null;
    const o = ofertas.obtener(v.id);
    const u = ofertas.deUsuario(o, v.userId);
    registrar(client,
        `💰 **Venta de promoción** #${v.id} · ${v.nombre} → <@${v.userId}> (\`${v.userId}\`) · $${fmt(o.precio)} MXN · lleva ${u.ventas}/${o.limite}`);
    actualizar(client, v.id);
    revisar(client).catch(err => console.error('[promocion] revisar:', err.message));
    return v;
}

// Canal borrado: si era un ticket de promoción sin pagar, vuelve la plaza.
function alBorrarCanal(client, channelId) {
    const r = ofertas.liberarCanal(channelId);
    if (r) actualizar(client, r.id);
    return r;
}

function iniciar(client) {
    const guild = client.guilds.cache.get(config.GUILD_ID);
    // Sin el servidor cargado (una caída de Discord al arrancar) no se sabe qué
    // tickets existen: no se suelta ninguna plaza.
    if (guild?.channels?.cache?.size) ofertas.reconciliar(id => guild.channels.cache.has(id));
    for (const o of ofertas.todas()) if (!o.cerrada) actualizar(client, o.id);

    const ronda = () => revisar(client).catch(err => console.error('[promocion] revisar:', err.message));
    ronda();
    const t = setInterval(ronda, REVISION_MS);
    t.unref?.();
    console.log(`[promocion] ${ofertas.todas().filter(o => ofertas.activa(o)).length} promoción(es) activa(s).`);
    return t;
}

module.exports = {
    E, MOTIVOS, ahorroDe, textoMencion, pausar, reanudar, quitar, buildContainer, buildTexto, buildRow, bannerDe, guardarImagen,
    publicar, actualizar, registrar, terminar, revisar, alConfirmarPago, alBorrarCanal, iniciar,
};
