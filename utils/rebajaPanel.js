'use strict';

const fs = require('fs');
const path = require('path');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const config = require('../config');
const { dataPath } = require('./dataDir');
const v2 = require('./panelV2');
const rebajas = require('./rebajas');
const groupMembership = require('./groupMembership');
const logCanales = require('./logCanales');

// ── La tarjeta de una rebaja ──────────────────────────────────────────────────
// Lo más importante que dice, y lo dice tres veces (título, detalles y aviso):
// que el precio SOLO vale recibiendo desde esa comunidad. Quien está en las
// demás comunidades de 7x no puede salir pensando que también le toca.

const COLOR_ACTIVA = 0x57F287;
const COLOR_PAUSA = 0xFEE75C;
const COLOR_FIN = 0x2B2D31;
const DIR_IMAGENES = dataPath('rebajas');
const MOTIVOS = { agotada: 'Se agotó', owner: 'Finalizada', quitada: 'Retirada' };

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

const textoMencion = r => (!r.mencion ? null : r.mencion === 'everyone' ? '@everyone' : `<@&${r.mencion}>`);
const labelDe = r => rebajas.grupo(r.grupo)?.label ?? r.grupo;

// Unas cuantas cantidades de ejemplo dentro del rango, con su precio normal
// tachado al lado: así se ve el ahorro sin hacer cuentas.
function ejemplos(r) {
    const candidatos = [r.min, 1000, 2000, 5000, 10000, r.max].filter(n => n >= r.min && n <= r.max);
    return [...new Set(candidatos)].sort((a, b) => a - b).slice(0, 5);
}

function lineaEjemplo(r, robux) {
    const normal = rebajas.normalDe(robux);
    return `${E.robux} **${fmt(robux)}** Robux → **$${fmt(rebajas.precioDe(r.precio1k, robux))} MXN**` +
        (rebajas.ahorra(r.precio1k, robux) ? ` ~~$${fmt(normal)}~~` : '');
}

function buildTexto(r) {
    const g = rebajas.grupo(r.grupo);
    const label = labelDe(r);
    const otras = Object.entries(config.CHECK_GROUPS).filter(([k]) => k !== r.grupo).map(([, x]) => x.label);
    const cabecera = [
        `# ${E.shop} ${r.nombre}`,
        `## ${E.money} $${fmt(r.precio1k)} MXN por cada 1,000 Robux`,
        `Solo recibiendo desde **${label}**`,
    ];

    if (!rebajas.activa(r)) {
        return [
            ...cabecera,
            '',
            `### ${E.down} Rebaja terminada`,
            `${MOTIVOS[r.motivo] ?? MOTIVOS.owner} <t:${seg(r.cerrada)}:R>. Las compras por comunidad siguen con su precio normal.`,
        ].join('\n');
    }

    const disp = rebajas.disponibles(r);
    return [
        ...cabecera,
        '',
        `### ${E.point} Precios con rebaja`,
        ...ejemplos(r).map(n => lineaEjemplo(r, n)),
        '',
        `### ${E.point} Detalles`,
        `${E.point} **Se envía desde:** ${g?.link ? `[${label}](${g.link})` : label}`,
        `${E.point} **Requisito:** llevar **${groupMembership.diasMinimos(r.grupo)} días** en esa comunidad`,
        `${E.point} **Cantidades:** de ${fmt(r.min)} a ${fmt(r.max)} Robux, de ${rebajas.PASO} en ${rebajas.PASO}`,
        ...(disp === null ? [] : [`${E.point} **Disponibles:** ${fmt(disp)} Robux`]),
        '',
        `${E.alert} **Esta rebaja es SOLO para ${label}.** No aplica a ${otras.length ? otras.join(', ') : 'las demás comunidades'}: ` +
            'las compras desde el panel de tickets siguen con el precio normal.',
        '',
        r.pausada
            ? '⏸️ **Rebaja en pausa.** Las compras están detenidas por el momento: vuelve a intentarlo más tarde.'
            : 'Pulsa el botón, escribe tu usuario de Roblox y cuántos Robux quieres. Se abre tu ticket con el precio de la rebaja.',
    ].join('\n');
}

function buildRow(r, { muestra = false } = {}) {
    const boton = new ButtonBuilder().setCustomId(muestra ? 'rbj_muestra' : `rbj_buy:${r.id}`).setEmoji('🛒');
    if (!rebajas.activa(r)) {
        boton.setLabel('Rebaja terminada').setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else if (r.pausada) {
        boton.setLabel('En pausa').setEmoji('⏸️').setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else if (rebajas.maxAhora(r) < r.min) {
        boton.setLabel('Agotada por ahora').setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else {
        boton.setLabel('Comprar con rebaja').setStyle(ButtonStyle.Success).setDisabled(muestra);
    }
    return new ActionRowBuilder().addComponents(boton);
}

function buildContainer(r, { muestra = false, imagen = null } = {}) {
    const viva = rebajas.activa(r);
    return v2.tarjeta({
        color: !viva ? COLOR_FIN : r.pausada ? COLOR_PAUSA : COLOR_ACTIVA,
        mencion: viva && !r.pausada ? textoMencion(r) : null,
        texto: buildTexto(r),
        imagen: imagen ? `attachment://${imagen}` : null,
        pie: `7x Community • Precio de rebaja solo para envíos desde ${labelDe(r)} · no se combina con cupones ni con el descuento de fidelidad`,
        filas: [buildRow(r, { muestra })],
    });
}

function bannerDe(r) {
    const ruta = r.imagen ? path.join(DIR_IMAGENES, r.imagen) : null;
    return { exists: Boolean(ruta && fs.existsSync(ruta)), path: ruta, name: r.imagen };
}

function guardarImagen(id, buffer, ext) {
    fs.mkdirSync(DIR_IMAGENES, { recursive: true });
    const nombre = `rebaja-${id}.${ext}`;
    fs.writeFileSync(path.join(DIR_IMAGENES, nombre), buffer);
    return nombre;
}

// ── Publicar y actualizar ─────────────────────────────────────────────────────

async function publicar(canal, r) {
    const banner = bannerDe(r);
    const msg = await canal.send({
        ...v2.payload(buildContainer(r, { imagen: banner.exists ? banner.name : null }), banner),
        allowedMentions: r.mencion === 'everyone' ? { parse: ['everyone'] }
            : r.mencion ? { parse: [], roles: [r.mencion] } : { parse: [] },
    });
    rebajas.cambiar(r.id, x => { x.canalId = canal.id; x.mensajeId = msg.id; });
    return msg;
}

// Las ediciones de una misma rebaja, en fila.
const colas = new Map();

function actualizar(client, id) {
    const previa = colas.get(id) ?? Promise.resolve();
    const tarea = previa.then(() => editar(client, id)).catch(err =>
        console.warn(`[rebaja] No se pudo actualizar la tarjeta ${id}:`, err.message));
    colas.set(id, tarea);
    tarea.finally(() => { if (colas.get(id) === tarea) colas.delete(id); });
    return tarea;
}

async function editar(client, id) {
    const r = rebajas.obtener(id);
    if (!r?.canalId || !r.mensajeId) return;
    const canal = client.channels.cache.get(r.canalId) ?? await client.channels.fetch(r.canalId).catch(() => null);
    const msg = await canal?.messages.fetch(r.mensajeId).catch(() => null);
    if (!msg) return;
    const banner = bannerDe(r);
    await msg.edit({
        ...v2.editPayload(buildContainer(r, { imagen: banner.exists ? banner.name : null }), banner),
        allowedMentions: { parse: [] },
    });
}

async function registrar(client, texto) {
    const guild = client?.guilds?.cache?.get(config.GUILD_ID);
    if (!guild) return;
    await logCanales.enviar(guild, 'promociones', { content: texto, allowedMentions: { parse: [] } }).catch(() => {});
}

const resumenVentas = r => `**${r.ventas.length}** venta${r.ventas.length === 1 ? '' : 's'} · ${fmt(rebajas.vendidos(r))} Robux · $${fmt(rebajas.ingresos(r))} MXN`;

// ── Vida de una rebaja ────────────────────────────────────────────────────────

async function terminar(client, id, motivo, quien = null) {
    if (!rebajas.cerrar(id, motivo)) return false;
    await actualizar(client, id);
    const r = rebajas.obtener(id);
    if (!r) return true;
    await registrar(client, `🏁 **Rebaja terminada** #${id} · ${r.nombre} · ${MOTIVOS[motivo] ?? motivo}${quien ? ` por <@${quien}>` : ''} · ${resumenVentas(r)}`);
    return true;
}

async function pausar(client, id, quien) {
    if (!rebajas.pausar(id, quien)) return false;
    await actualizar(client, id);
    await registrar(client, `⏸️ **Rebaja pausada** #${id} · ${rebajas.obtener(id).nombre} · por <@${quien}>`);
    return true;
}

async function reanudar(client, id, quien) {
    if (!rebajas.reanudar(id)) return false;
    await actualizar(client, id);
    await registrar(client, `▶️ **Rebaja reanudada** #${id} · ${rebajas.obtener(id).nombre} · por <@${quien}>`);
    return true;
}

// Termina la rebaja y BORRA su publicación (si se deja; si no, queda terminada).
async function quitar(client, id, quien) {
    const r = rebajas.obtener(id);
    if (!r || !rebajas.quitar(id)) return { ok: false };
    await colas.get(id)?.catch(() => {});

    let borrada = !(r.canalId && r.mensajeId);
    if (!borrada) {
        const canal = client.channels.cache.get(r.canalId) ?? await client.channels.fetch(r.canalId).catch(() => null);
        const msg = await canal?.messages?.fetch(r.mensajeId).catch(() => null);
        borrada = msg ? await msg.delete().then(() => true).catch(() => false) : true;
    }

    if (borrada) {
        rebajas.cambiar(id, x => { x.mensajeId = null; });
        if (r.imagen) fs.rmSync(path.join(DIR_IMAGENES, r.imagen), { force: true });
    } else {
        await actualizar(client, id);
    }

    await registrar(client,
        `🗑️ **Rebaja quitada** #${id} · ${r.nombre} · por <@${quien}> · ` +
        `${borrada ? 'publicación borrada' : 'no se pudo borrar la publicación: queda como terminada'} · ${resumenVentas(r)}`);
    return { ok: true, borrada };
}

// Se agota cuando lo VENDIDO ya no deja ni la compra mínima. Si lo que falta
// está solo apartado, espera: un ticket sin pagar lo devolvería.
async function revisar(client) {
    for (const r of rebajas.todas()) {
        if (rebajas.activa(r) && r.tope !== null && r.tope - rebajas.vendidos(r) < r.min) {
            await terminar(client, r.id, 'agotada');
        }
    }
}

// Pago confirmado en un ticket. Nunca lanza: lo llama el registro del pedido.
async function alConfirmarPago(client, channelId) {
    const v = rebajas.confirmarCanal(channelId);
    if (!v) return null;
    registrar(client,
        `💰 **Venta de rebaja** #${v.id} · ${v.nombre} → <@${v.userId}> (\`${v.userId}\`) · ${fmt(v.robux)} Robux · $${fmt(v.precio)} MXN`);
    actualizar(client, v.id);
    revisar(client).catch(err => console.error('[rebaja] revisar:', err.message));
    return v;
}

function alBorrarCanal(client, channelId) {
    const r = rebajas.liberarCanal(channelId);
    if (r) actualizar(client, r.id);
    return r;
}

function iniciar(client) {
    const guild = client.guilds.cache.get(config.GUILD_ID);
    // Sin el servidor cargado no se sabe qué tickets existen: no se suelta nada.
    if (guild?.channels?.cache?.size) rebajas.reconciliar(id => guild.channels.cache.has(id));
    for (const r of rebajas.todas()) if (rebajas.activa(r)) actualizar(client, r.id);
    revisar(client).catch(err => console.error('[rebaja] revisar:', err.message));
    console.log(`[rebaja] ${rebajas.todas().filter(rebajas.activa).length} rebaja(s) activa(s).`);
}

module.exports = {
    E, MOTIVOS, labelDe, textoMencion, buildTexto, buildRow, buildContainer, bannerDe, guardarImagen,
    publicar, actualizar, registrar, terminar, pausar, reanudar, quitar, revisar, alConfirmarPago, alBorrarCanal, iniciar,
};
