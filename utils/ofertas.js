'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { dataPath, ensureDataDir } = require('./dataDir');
const { lookup, MIN, MAX } = require('../data/prices');
const gp = require('./gamepassPrecios');
const plus = require('./plusPrecios');

// ── Promociones (/promocion) ──────────────────────────────────────────────────
//
// "3.000 Robux por $200 MXN, máximo 3 compras por usuario, durante 2 días".
// (Nada que ver con utils/promociones.js, que son los MDs a los clientes.)
//
// Aquí sólo viven los DATOS y las reglas; la tarjeta está en ofertaPanel.js y
// el comando y la compra en handlers/promocionFlow.js.
//
// Una plaza tiene dos estados, y los dos cuentan para el límite y el stock:
//
//   - RESERVA: al abrir el ticket. Sin esto, con una sola plaza libre podrían
//     abrirse diez tickets a precio de promoción.
//   - VENTA:   al confirmarse el pago.
//
// Un ticket que se cierra sin pagar devuelve su plaza. Todo va a disco: el bot
// se reinicia en cada despliegue y una promoción dura días.

const FILE = dataPath('ofertas.json');
const TMP = FILE + '.tmp';

const MIN_DURACION_MS = 10 * 60_000;
const MAX_DURACION_MS = 90 * 86_400_000;

// Las formas de entrega. `apartado` es el del panel de tickets: si está apagado
// con /ticketactive, por ahí no se puede entregar y la promoción tampoco.
const ENTREGAS = {
    comunidad: { label: 'Comunidad de Roblox',    apartado: 'comprar' },
    gamepass:  { label: 'Gamepass (tax cubierto)', apartado: 'comprar_gamepass' },
    plus:      { label: 'Roblox Plus',            apartado: 'comprar_plus' },
};

function load() {
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        return { seq: d.seq ?? 0, ofertas: d.ofertas ?? {} };
    } catch {
        return { seq: 0, ofertas: {} };
    }
}

function save(d) {
    ensureDataDir();
    fs.writeFileSync(TMP, JSON.stringify(d, null, 2), 'utf8');
    fs.renameSync(TMP, FILE);
}

// ── Duración ──────────────────────────────────────────────────────────────────

const UNIDADES = [
    [/^(m|min|mins|minuto|minutos)$/, 60_000],
    [/^(h|hr|hrs|hora|horas)$/, 3_600_000],
    [/^(d|dia|dias)$/, 86_400_000],
    [/^(s|sem|semana|semanas)$/, 7 * 86_400_000],
];

// "3d", "12h", "1d 12h", "90 min", "2 días", "1 semana". null si hay algo que
// no se entiende: adivinar cuánto dura una promoción es vender de más.
function parseDuracion(texto) {
    const limpio = String(texto ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/\by\b|,/g, ' ').trim();
    if (!limpio) return null;

    let total = 0;
    const resto = limpio.replace(/(\d+)\s*([a-z]+)/g, (todo, n, u) => {
        const unidad = UNIDADES.find(([re]) => re.test(u));
        if (!unidad) return todo;
        total += Number(n) * unidad[1];
        return '';
    }).trim();

    return resto || total <= 0 ? null : total;
}

function errorDuracion(ms) {
    if (ms === null) return 'No entendí la duración. Ejemplos: `12h`, `3d`, `1d 12h`, `1 semana`.';
    if (ms < MIN_DURACION_MS) return 'La duración mínima es de **10 minutos**.';
    if (ms > MAX_DURACION_MS) return 'La duración máxima es de **90 días**.';
    return null;
}

// ── El precio normal ──────────────────────────────────────────────────────────

// Lo que cuestan HOY esos Robux por esa vía, y lo que hay que crear/enviar.
// Sale de las tablas y nunca se escribe a mano: el precio tachado de una
// promoción tiene que ser el de verdad.
function normalDe(entrega, robux) {
    const fmt = n => n.toLocaleString('es-MX');
    if (entrega === 'comunidad') {
        const p = lookup(robux);
        if (!p) return { ok: false, error: `Por comunidad vendemos entre **${fmt(MIN)}** y **${fmt(MAX)}** Robux.` };
        if (p.rounded) return { ok: false, error: `**${fmt(robux)}** no está en la tabla de comunidad. La cantidad más cercana es **${fmt(p.amount)}**.` };
        return { ok: true, normal: parseFloat(p.price.replace(/[$,]/g, '')), datos: { robux, recibe: robux } };
    }
    if (entrega === 'gamepass') {
        if (!gp.cubiertoEnRango(robux)) {
            return { ok: false, error: `Por gamepass, el mínimo son **${fmt(gp.G.MIN_ROBUX)}** Robux y el gamepass a crear no puede pasar de **${fmt(gp.G.MAX_ROBUX)}**.` };
        }
        return {
            ok: true, normal: gp.precioCubierto(robux),
            datos: { cantidad: robux, cubierto: true, robux: gp.gamepassParaRecibir(robux), recibe: robux },
        };
    }
    if (entrega === 'plus') {
        const error = plus.errorCantidad(robux);
        if (error) return { ok: false, error };
        return { ok: true, normal: plus.precioDe(robux), datos: { robux, recibe: robux } };
    }
    return { ok: false, error: 'Forma de entrega desconocida.' };
}

// ── Crear y consultar ─────────────────────────────────────────────────────────

function crear(datos, ahora = Date.now()) {
    const d = load();
    d.seq += 1;
    const id = String(d.seq);
    d.ofertas[id] = {
        id,
        nombre: datos.nombre,
        robux: datos.robux,
        precio: datos.precio,
        normal: datos.normal,
        entrega: datos.entrega,
        limite: datos.limite,
        stock: datos.stock ?? null,
        creada: ahora,
        fin: ahora + datos.duracion,
        creadaPor: datos.creadaPor,
        mencion: datos.mencion ?? null,
        imagen: null,
        canalId: null,
        mensajeId: null,
        cerrada: null,
        motivo: null,
        pausada: null,
        quitada: null,
        reservas: {},
        ventas: [],
    };
    save(d);
    return d.ofertas[id];
}

function obtener(id) {
    return load().ofertas[String(id)] ?? null;
}

function todas() {
    return Object.values(load().ofertas).sort((a, b) => Number(b.id) - Number(a.id));
}

// Cambia una oferta y la guarda. `fn` la recibe y puede devolver un resultado.
function cambiar(id, fn) {
    const d = load();
    const o = d.ofertas[String(id)];
    if (!o) return null;
    const r = fn(o);
    save(d);
    return r === undefined ? o : r;
}

function borrar(id) {
    const d = load();
    delete d.ofertas[String(id)];
    save(d);
}

// ── Cuentas ───────────────────────────────────────────────────────────────────

const activa = (o, ahora = Date.now()) => Boolean(o) && !o.cerrada && ahora < o.fin;

const usadas = o => o.ventas.length + Object.keys(o.reservas).length;

// Plazas libres, o null si no hay tope.
const libres = o => (o.stock === null ? null : Math.max(0, o.stock - usadas(o)));

function deUsuario(o, userId) {
    const u = String(userId);
    const ventas = o.ventas.filter(v => v.userId === u).length;
    const reservas = Object.values(o.reservas).filter(r => r.userId === u).length;
    return { ventas, reservas, total: ventas + reservas, quedan: Math.max(0, o.limite - ventas - reservas) };
}

// Si esa persona puede comprarla ahora. { ok } | { ok:false, motivo }.
function puedeComprar(o, userId, ahora = Date.now()) {
    if (!activa(o, ahora)) return { ok: false, motivo: 'terminada' };
    if (o.pausada) return { ok: false, motivo: 'pausada' };
    const u = deUsuario(o, userId);
    if (u.ventas >= o.limite) return { ok: false, motivo: 'limite' };
    if (u.total >= o.limite) return { ok: false, motivo: 'limite_reserva' };
    if (libres(o) === 0) return { ok: false, motivo: o.ventas.length >= o.stock ? 'agotada' : 'agotada_ahora' };
    return { ok: true };
}

function mensajeNoPuede(o, motivo) {
    const n = o?.limite ?? 0;
    return {
        terminada: '⌛ Esta promoción ya terminó.',
        pausada: '⏸️ Esta promoción está **en pausa** por el momento. Vuelve a intentarlo más tarde.',
        limite: `❌ Ya usaste tus **${n}** compra${n === 1 ? '' : 's'} de esta promoción: es el máximo por usuario.`,
        limite_reserva: `❌ Llegaste al máximo de **${n}** compra${n === 1 ? '' : 's'} por usuario, contando la que tienes en un ticket abierto.`,
        agotada: '❌ Esta promoción se agotó.',
        agotada_ahora: '⏳ Ahora mismo todas las plazas están apartadas en tickets abiertos. Si alguno no se paga, se libera: inténtalo más tarde.',
    }[motivo] ?? '❌ Esta promoción no está disponible.';
}

// ── Reservas y ventas ─────────────────────────────────────────────────────────

// Aparta una plaza. Comprobar y apuntar van en el MISMO paso, sin nada
// asíncrono en medio: dos clics a la vez no pueden llevarse la última plaza.
function reservar(id, userId, ahora = Date.now()) {
    const d = load();
    const o = d.ofertas[String(id)];
    const r = puedeComprar(o, userId, ahora);
    if (!r.ok) return r;
    const reservaId = crypto.randomBytes(6).toString('hex');
    o.reservas[reservaId] = { userId: String(userId), channelId: null, ts: ahora };
    save(d);
    return { ok: true, reservaId };
}

function asignarCanal(id, reservaId, channelId) {
    return cambiar(id, o => {
        if (!o.reservas[reservaId]) return false;
        o.reservas[reservaId].channelId = String(channelId);
        return true;
    });
}

function liberar(id, reservaId) {
    return cambiar(id, o => {
        const estaba = Boolean(o.reservas[reservaId]);
        delete o.reservas[reservaId];
        return estaba;
    });
}

function buscarReserva(d, channelId) {
    for (const o of Object.values(d.ofertas)) {
        for (const [rid, r] of Object.entries(o.reservas)) {
            if (r.channelId === String(channelId)) return { o, rid, r };
        }
    }
    return null;
}

// Pago confirmado en ese ticket: la reserva pasa a venta. null si el ticket no
// es de una promoción o ya estaba contado (confirmar dos veces no cuenta dos).
// Vale aunque la promoción ya haya terminado: el ticket se abrió a tiempo.
function confirmarCanal(channelId, ahora = Date.now()) {
    const d = load();
    const x = buscarReserva(d, channelId);
    if (!x) return null;
    delete x.o.reservas[x.rid];
    x.o.ventas.push({ userId: x.r.userId, channelId: String(channelId), ts: ahora });
    save(d);
    return { id: x.o.id, nombre: x.o.nombre, userId: x.r.userId };
}

// Ticket cerrado sin pagar: la plaza vuelve. null si no había nada apartado.
function liberarCanal(channelId) {
    const d = load();
    const x = buscarReserva(d, channelId);
    if (!x) return null;
    delete x.o.reservas[x.rid];
    save(d);
    return { id: x.o.id, nombre: x.o.nombre, userId: x.r.userId };
}

// Al arrancar: las reservas cuyo ticket ya no existe (se borró con el bot
// apagado, o se cayó a mitad de crearlo) se devuelven. Los ids tocados.
function reconciliar(existeCanal) {
    const d = load();
    const tocadas = new Set();
    for (const o of Object.values(d.ofertas)) {
        for (const [rid, r] of Object.entries(o.reservas)) {
            if (r.channelId && existeCanal(r.channelId)) continue;
            delete o.reservas[rid];
            tocadas.add(o.id);
        }
    }
    if (tocadas.size) save(d);
    return [...tocadas];
}

// ── Cerrar y extender ─────────────────────────────────────────────────────────

function cerrar(id, motivo, ahora = Date.now()) {
    return cambiar(id, o => {
        if (o.cerrada) return false;
        o.cerrada = ahora;
        o.motivo = motivo;
        return true;
    });
}

// En pausa no se vende, pero sigue viva: el reloj corre y los tickets ya
// abiertos se pueden pagar. Reanudar la deja como estaba.
function pausar(id, quien, ahora = Date.now()) {
    return cambiar(id, o => {
        if (!activa(o, ahora) || o.pausada) return false;
        o.pausada = ahora;
        o.pausadaPor = String(quien);
        return true;
    });
}

function reanudar(id, ahora = Date.now()) {
    return cambiar(id, o => {
        if (!activa(o, ahora) || !o.pausada) return false;
        o.pausada = null;
        o.pausadaPor = null;
        return true;
    });
}

// Quitada = terminada y SIN publicación. El registro se queda: sus ventas
// siguen contando y un ticket abierto antes se puede pagar.
function quitar(id, ahora = Date.now()) {
    return cambiar(id, o => {
        if (o.quitada) return false;
        o.quitada = ahora;
        o.pausada = null;
        if (!o.cerrada) {
            o.cerrada = ahora;
            o.motivo = 'quitada';
        }
        return true;
    });
}

function extender(id, ms, ahora = Date.now()) {
    return cambiar(id, o => {
        if (!activa(o, ahora)) return false;
        if (o.fin + ms - ahora > MAX_DURACION_MS) return false;
        o.fin += ms;
        return true;
    });
}

module.exports = {
    ENTREGAS, parseDuracion, errorDuracion, normalDe,
    crear, obtener, todas, cambiar, borrar,
    activa, usadas, libres, deUsuario, puedeComprar, mensajeNoPuede,
    reservar, asignarCanal, liberar, confirmarCanal, liberarCanal, reconciliar,
    cerrar, extender, pausar, reanudar, quitar,
    __test: { load, save, FILE },
};
