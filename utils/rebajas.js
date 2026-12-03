'use strict';

const fs = require('fs');
const crypto = require('crypto');
const config = require('../config');
const { dataPath, ensureDataDir } = require('./dataDir');
const { lookup, MIN, MAX } = require('../data/prices');

// ── Rebajas por comunidad (/rebaja) ───────────────────────────────────────────
//
// "En Coco's Scoops, cada 1,000 Robux a $110 MXN". Es un precio por 1,000 que
// SOLO vale recibiendo desde ESA comunidad: el resto de compras por comunidad
// siguen con la tabla de siempre. Por eso tiene su propia tarjeta y su propio
// ticket (rebaja-cocos-0001), y no toca el panel de tickets.
//
// Cada compra aparta sus Robux del tope al abrir el ticket y cuenta como venta
// al confirmarse el pago. Un ticket que se cierra sin pagar los devuelve. Igual
// que /promocion (utils/ofertas.js), pero en Robux en vez de en plazas.

const FILE = dataPath('rebajas.json');
const TMP = FILE + '.tmp';
const PASO = 100;

function load() {
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        return { seq: d.seq ?? 0, rebajas: d.rebajas ?? {} };
    } catch {
        return { seq: 0, rebajas: {} };
    }
}

function save(d) {
    ensureDataDir();
    fs.writeFileSync(TMP, JSON.stringify(d, null, 2), 'utf8');
    fs.renameSync(TMP, FILE);
}

const fmt = n => Number(n).toLocaleString('es-MX');
const grupo = clave => config.CHECK_GROUPS[clave] ?? null;

// ── Precios ───────────────────────────────────────────────────────────────────

const precioDe = (precio1k, robux) => Math.round((robux * precio1k) / 1000);

// Lo que cuesta esa cantidad por comunidad, con la tabla de siempre.
function normalDe(robux) {
    const p = lookup(robux);
    return p && !p.rounded ? parseFloat(p.price.replace(/[$,]/g, '')) : null;
}

// Rango y precio de una rebaja nueva. null si vale; si no, el porqué. En TODO
// el rango tiene que salir más barato que la tabla: si no, en alguna cantidad
// la "rebaja" cobraría de más.
function errorRango(precio1k, min, max) {
    if (min % PASO || max % PASO) return `El mínimo y el máximo tienen que ir de **${PASO}** en **${PASO}**.`;
    if (min < MIN) return `El mínimo no puede ser menor que **${fmt(MIN)}** Robux.`;
    if (max > MAX) return `El máximo no puede pasar de **${fmt(MAX)}** Robux.`;
    if (min > max) return 'El mínimo no puede ser mayor que el máximo.';
    for (let r = min; r <= max; r += PASO) {
        const normal = normalDe(r);
        if (normal !== null && precioDe(precio1k, r) >= normal) {
            const tope = r - PASO;
            return `Con **$${fmt(precio1k)}** por 1,000, **${fmt(r)} Robux** costarían $${fmt(precioDe(precio1k, r))} y el precio normal es **$${fmt(normal)}**: ` +
                'ahí ya no sería una rebaja. ' +
                (tope >= min ? `Pon un máximo de **${fmt(tope)}** o baja el precio.` : 'Baja el precio.');
        }
    }
    return null;
}

// El máximo más alto (hasta `hasta`) en el que la rebaja sigue siendo más
// barata en TODAS las cantidades desde `min`. null si ni el mínimo lo es.
function maxValido(precio1k, min, hasta) {
    let ok = null;
    for (let r = min; r <= Math.min(hasta, MAX); r += PASO) {
        const normal = normalDe(r);
        if (normal !== null && precioDe(precio1k, r) >= normal) break;
        ok = r;
    }
    return ok;
}

// ── Crear y consultar ─────────────────────────────────────────────────────────

function crear(datos, ahora = Date.now()) {
    const d = load();
    d.seq += 1;
    const id = String(d.seq);
    d.rebajas[id] = {
        id,
        grupo: datos.grupo,
        nombre: datos.nombre,
        precio1k: datos.precio1k,
        min: datos.min,
        max: datos.max,
        tope: datos.tope ?? null,
        creada: ahora,
        creadaPor: datos.creadaPor,
        mencion: datos.mencion ?? null,
        imagen: null,
        canalId: null,
        mensajeId: null,
        pausada: null,
        cerrada: null,
        motivo: null,
        quitada: null,
        reservas: {},
        ventas: [],
    };
    save(d);
    return d.rebajas[id];
}

const obtener = id => load().rebajas[String(id)] ?? null;
const todas = () => Object.values(load().rebajas).sort((a, b) => Number(b.id) - Number(a.id));

function cambiar(id, fn) {
    const d = load();
    const r = d.rebajas[String(id)];
    if (!r) return null;
    const res = fn(r);
    save(d);
    return res === undefined ? r : res;
}

function borrar(id) {
    const d = load();
    delete d.rebajas[String(id)];
    save(d);
}

// ── Cuentas ───────────────────────────────────────────────────────────────────

const activa = r => Boolean(r) && !r.cerrada;
const vendidos = r => r.ventas.reduce((t, v) => t + v.robux, 0);
const apartados = r => Object.values(r.reservas).reduce((t, x) => t + x.robux, 0);
const ingresos = r => r.ventas.reduce((t, v) => t + v.precio, 0);

// Robux que quedan del tope, o null si no tiene.
const disponibles = r => (r.tope === null ? null : Math.max(0, r.tope - vendidos(r) - apartados(r)));

// Lo máximo que se puede pedir AHORA: el máximo de la rebaja o lo que quede del
// tope, en múltiplos de PASO.
function maxAhora(r) {
    const d = disponibles(r);
    return d === null ? r.max : Math.min(r.max, Math.floor(d / PASO) * PASO);
}

function puedeComprar(r) {
    if (!activa(r)) return { ok: false, motivo: 'terminada' };
    if (r.pausada) return { ok: false, motivo: 'pausada' };
    if (maxAhora(r) < r.min) {
        const sinApartados = r.tope - vendidos(r);
        return { ok: false, motivo: sinApartados >= r.min ? 'agotada_ahora' : 'agotada' };
    }
    return { ok: true };
}

function mensajeNoPuede(r, motivo) {
    return {
        terminada: '⌛ Esta rebaja ya terminó.',
        pausada: '⏸️ Esta rebaja está **en pausa** por el momento. Vuelve a intentarlo más tarde.',
        agotada: '❌ Esta rebaja se agotó.',
        agotada_ahora: '⏳ Ahora mismo todos los Robux de esta rebaja están apartados en tickets abiertos. Si alguno no se paga, se liberan: inténtalo más tarde.',
    }[motivo] ?? '❌ Esta rebaja no está disponible.';
}

// "2500", "2,500", "2.500", "2.5k", "3k". null si no es un número.
function parseCantidad(texto) {
    const t = String(texto ?? '').trim().toLowerCase().replace(/\s+/g, '');
    const k = t.match(/^(\d+(?:[.,]\d+)?)k$/);
    if (k) return Math.round(parseFloat(k[1].replace(',', '.')) * 1000);
    if (!/^\d{1,3}([.,]?\d{3})*$|^\d+$/.test(t)) return null;
    return parseInt(t.replace(/[.,]/g, ''), 10);
}

// null si esa cantidad se puede pedir ahora; si no, el porqué.
function errorCantidad(r, robux) {
    if (!Number.isInteger(robux) || robux <= 0) return 'Escribe una cantidad de Robux válida, por ejemplo **2500**.';
    if (robux % PASO) return `La cantidad tiene que ir de **${PASO}** en **${PASO}** (por ejemplo ${fmt(Math.floor(robux / PASO) * PASO || r.min)}).`;
    if (robux < r.min) return `El mínimo de esta rebaja son **${fmt(r.min)}** Robux.`;
    if (robux > r.max) return `El máximo de esta rebaja son **${fmt(r.max)}** Robux.`;
    const tope = maxAhora(r);
    if (robux > tope) return `Ahora mismo solo quedan **${fmt(tope)}** Robux disponibles en esta rebaja.`;
    return null;
}

// ── Reservas y ventas ─────────────────────────────────────────────────────────

// Comprobar y apartar en el MISMO paso: dos clics a la vez no se llevan los
// últimos Robux del tope.
function reservar(id, userId, robux, ahora = Date.now()) {
    const d = load();
    const r = d.rebajas[String(id)];
    const p = puedeComprar(r);
    if (!p.ok) return p;
    if (errorCantidad(r, robux)) return { ok: false, motivo: 'cantidad', error: errorCantidad(r, robux) };
    const reservaId = crypto.randomBytes(6).toString('hex');
    r.reservas[reservaId] = { userId: String(userId), robux, precio: precioDe(r.precio1k, robux), channelId: null, ts: ahora };
    save(d);
    return { ok: true, reservaId };
}

function asignarCanal(id, reservaId, channelId) {
    return cambiar(id, r => {
        if (!r.reservas[reservaId]) return false;
        r.reservas[reservaId].channelId = String(channelId);
        return true;
    });
}

function liberar(id, reservaId) {
    return cambiar(id, r => {
        const estaba = Boolean(r.reservas[reservaId]);
        delete r.reservas[reservaId];
        return estaba;
    });
}

function buscarReserva(d, channelId) {
    for (const r of Object.values(d.rebajas)) {
        for (const [rid, x] of Object.entries(r.reservas)) {
            if (x.channelId === String(channelId)) return { r, rid, x };
        }
    }
    return null;
}

// Pago confirmado: lo apartado pasa a venta. null si el ticket no era de una
// rebaja o ya se contó. Vale aunque la rebaja ya terminó: se abrió a tiempo.
function confirmarCanal(channelId, ahora = Date.now()) {
    const d = load();
    const b = buscarReserva(d, channelId);
    if (!b) return null;
    delete b.r.reservas[b.rid];
    b.r.ventas.push({ userId: b.x.userId, robux: b.x.robux, precio: b.x.precio, channelId: String(channelId), ts: ahora });
    save(d);
    return { id: b.r.id, nombre: b.r.nombre, userId: b.x.userId, robux: b.x.robux, precio: b.x.precio };
}

function liberarCanal(channelId) {
    const d = load();
    const b = buscarReserva(d, channelId);
    if (!b) return null;
    delete b.r.reservas[b.rid];
    save(d);
    return { id: b.r.id, userId: b.x.userId };
}

// Al arrancar: lo apartado en tickets que ya no existen vuelve al tope.
function reconciliar(existeCanal) {
    const d = load();
    const tocadas = new Set();
    for (const r of Object.values(d.rebajas)) {
        for (const [rid, x] of Object.entries(r.reservas)) {
            if (x.channelId && existeCanal(x.channelId)) continue;
            delete r.reservas[rid];
            tocadas.add(r.id);
        }
    }
    if (tocadas.size) save(d);
    return [...tocadas];
}

// ── Estado ────────────────────────────────────────────────────────────────────

function cerrar(id, motivo, ahora = Date.now()) {
    return cambiar(id, r => {
        if (r.cerrada) return false;
        r.cerrada = ahora;
        r.motivo = motivo;
        r.pausada = null;
        return true;
    });
}

function pausar(id, quien, ahora = Date.now()) {
    return cambiar(id, r => {
        if (!activa(r) || r.pausada) return false;
        r.pausada = ahora;
        r.pausadaPor = String(quien);
        return true;
    });
}

function reanudar(id) {
    return cambiar(id, r => {
        if (!activa(r) || !r.pausada) return false;
        r.pausada = null;
        r.pausadaPor = null;
        return true;
    });
}

function quitar(id, ahora = Date.now()) {
    return cambiar(id, r => {
        if (r.quitada) return false;
        r.quitada = ahora;
        r.pausada = null;
        if (!r.cerrada) {
            r.cerrada = ahora;
            r.motivo = 'quitada';
        }
        return true;
    });
}

module.exports = {
    PASO, grupo, precioDe, normalDe, errorRango, maxValido,
    crear, obtener, todas, cambiar, borrar,
    activa, vendidos, apartados, ingresos, disponibles, maxAhora, puedeComprar, mensajeNoPuede,
    parseCantidad, errorCantidad,
    reservar, asignarCanal, liberar, confirmarCanal, liberarCanal, reconciliar,
    cerrar, pausar, reanudar, quitar,
    __test: { load, save, FILE },
};
