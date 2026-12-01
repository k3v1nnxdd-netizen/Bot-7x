'use strict';

// ── /promocion ────────────────────────────────────────────────────────────────
//
// Es dinero, así que lo que no puede romperse:
//
//   1. EL LÍMITE POR USUARIO Y EL STOCK SE CUMPLEN, contando los tickets
//      abiertos. Un ticket cerrado sin pagar devuelve la plaza; confirmar dos
//      veces no cuenta dos.
//   2. PASADA LA HORA NO SE VENDE, aunque la confirmación ya estuviera abierta.
//   3. EL PRECIO TACHADO ES EL DE LAS TABLAS, y no se crea un "descuento" que no
//      lo es.
//   4. NO SE ACUMULA con el descuento de fidelidad, ni con un botón falsificado.
//   5. EL REGISTRO DE PEDIDOS LEE EL PRECIO DE LA PROMOCIÓN.
//   6. NADA SE PUBLICA SIN PULSAR "PUBLICAR", y sólo el owner.

const { createSuite } = require('./testHarness');
const config = require('../../config');
const roblox = require('../../src/roblox/client');
const tickets = require('../../utils/tickets');
const communityStatus = require('../../utils/communityStatus');
const fidelidad = require('../../utils/fidelidad');
const apartados = require('../../utils/apartadosTicket');
const pendientes = require('../../utils/pedidosPendientes');
const logCanales = require('../../utils/logCanales');
const spam = require('../../utils/spam');
const ofertas = require('../../utils/ofertas');
const panel = require('../../utils/ofertaPanel');
const flujo = require('../../handlers/promocionFlow');
const compra = require('../../handlers/compraFlow');
const { handleButton } = require('../../handlers/buttons');
const { handleModal } = require('../../handlers/modals');

const A = '777000111222333444';
const B = '777000111222333555';
const HORA = 3_600_000;
let nMensaje = 0;

function nodos(json) {
    const out = [];
    (function rec(n) {
        if (Array.isArray(n)) return n.forEach(rec);
        if (!n || typeof n !== 'object') return;
        out.push(n);
        rec(n.components);
        rec(n.accessory);
    })(json);
    return out;
}
const planos = p => nodos((p?.components ?? []).map(c => (typeof c.toJSON === 'function' ? c.toJSON() : c)));
const textoDe = p => p?.content || planos(p).filter(n => n.type === 10).map(n => n.content).join('\n');
const botonesDe = p => planos(p).filter(n => n.type === 2);

function base(extra = {}) {
    return { nombre: 'Promo', robux: 3000, precio: 200, normal: 359, entrega: 'comunidad', limite: 3, stock: null, duracion: HORA, creadaPor: 'x', ...extra };
}

// Un Discord de mentira: un canal donde se publica y lo que se edita.
function mundoDiscord() {
    const enviados = [];
    const canal = {
        id: 'canal1',
        send: async p => {
            const msg = { id: `m${enviados.length + 1}`, url: 'https://discord/m', ediciones: [], edit: async e => { msg.ediciones.push(e); } };
            enviados.push({ p, msg });
            return msg;
        },
        messages: { fetch: async id => enviados.find(e => e.msg.id === id)?.msg ?? null },
    };
    const client = {
        channels: { cache: new Map([['canal1', canal]]), fetch: async id => (id === 'canal1' ? canal : null) },
        guilds: { cache: new Map([[config.GUILD_ID, { id: config.GUILD_ID, channels: { cache: new Map([['t1', {}]]) } }]]) },
    };
    return { enviados, canal, client };
}

function interaccion(customId, { userId = A, client = {}, campos = {}, opciones = null, canal = null } = {}) {
    spam.unlock(`modal:${userId}`);
    const r = [];
    // Un mensaje distinto cada vez: el antispam de botones va por mensaje.
    const message = { id: `msg${++nMensaje}` };
    const it = {
        replied: false, deferred: false, customId, message, user: { id: userId }, guild: { id: config.GUILD_ID }, guildId: config.GUILD_ID,
        client, channel: canal, respuestas: r, modal: null,
        fields: { getTextInputValue: id => campos[id] },
        deferReply: async () => { it.deferred = true; },
        deferUpdate: async () => { it.deferred = true; },
        editReply: async o => { r.push(o); },
        reply: async o => { r.push(o); it.replied = true; },
        followUp: async o => { r.push(o); },
        showModal: async m => { it.modal = m; },
    };
    if (opciones) {
        const get = k => opciones[k] ?? null;
        it.options = { getSubcommand: () => opciones.sub, getInteger: get, getString: get, getChannel: get, getRole: get, getAttachment: get, getFocused: () => opciones.foco ?? '' };
    }
    return it;
}
const limpiar = () => ofertas.__test.save({ seq: 0, ofertas: {} });
const ultima = it => it.respuestas.at(-1);

module.exports = async function run() {
    const { assert, finish } = createSuite('ofertas');

    const orig = {
        getUserByUsername: roblox.getUserByUsername, getHeadshot: roblox.getHeadshot,
        createTicket: tickets.createTicket, hasActiveTicket: tickets.hasActiveTicket,
        resumen: communityStatus.buildCommunitySummary, enviar: logCanales.enviar,
        disponible: apartados.disponible, estado: fidelidad.estado, tiene: fidelidad.tieneDescuento,
    };
    const logs = [];
    logCanales.enviar = async (g, tipo, p) => { logs.push([tipo, p.content, p.allowedMentions]); };
    roblox.getUserByUsername = async n => {
        if (n.toLowerCase() !== 'kreekcraft') throw new Error('not_found');
        return { id: 1402, name: 'KreekCraft', displayName: 'Kreek' };
    };
    roblox.getHeadshot = async () => 'https://tr.rbxcdn.com/h.png';
    communityStatus.buildCommunitySummary = async () => ({ texto: '\n### Estado en las comunidades', comunidades: [] });

    let creados = [];
    let abierto = false;
    tickets.hasActiveTicket = async () => abierto;
    tickets.createTicket = async (guild, userId, type, name, pedido) => {
        const ch = { id: `t${creados.length + 1}`, name, type, pedido, enviados: [], send: async p => { ch.enviados.push(p); return { id: 'm' }; }, toString: () => `<#t>` };
        creados.push(ch);
        return ch;
    };

    try {
        // ── Duración ─────────────────────────────────────────────────────────
        for (const [txt, ms] of [['3d', 72 * HORA], ['12h', 12 * HORA], ['1d 12h', 36 * HORA], ['1d12h', 36 * HORA], ['90 min', 1.5 * HORA],
            ['2 días', 48 * HORA], ['1 semana', 168 * HORA], ['1 día y 2 horas', 26 * HORA]]) {
            assert(ofertas.parseDuracion(txt) === ms, `"${txt}" se entiende`);
        }
        for (const malo of ['', 'mañana', '3', '3x', '2d pronto', '0h']) {
            assert(ofertas.parseDuracion(malo) === null, `"${malo}" no se adivina`);
        }
        assert(ofertas.errorDuracion(60_000) && ofertas.errorDuracion(91 * 24 * HORA) && !ofertas.errorDuracion(HORA), 'ni un minuto ni más de 90 días');

        // ── Precio normal ────────────────────────────────────────────────────
        assert(ofertas.normalDe('comunidad', 3000).normal === 359, 'comunidad: el precio sale de la tabla (3.000 → $359)');
        assert(!ofertas.normalDe('comunidad', 3001).ok, 'una cantidad que no está en la tabla no vale');
        const g = ofertas.normalDe('gamepass', 3000);
        assert(g.normal === 390 && g.datos.recibe === 3000 && g.datos.robux === 4286, 'gamepass: recibe 3.000, gamepass de 4.286');
        assert(ofertas.normalDe('plus', 3000).normal === 420 && !ofertas.normalDe('plus', 6000).ok, 'plus: precio propio y tope de 5.000');

        // ── Límite por usuario y stock ───────────────────────────────────────
        limpiar();
        let o = ofertas.crear(base({ limite: 2, stock: 3 }));
        let r1 = ofertas.reservar(o.id, A);
        ofertas.asignarCanal(o.id, r1.reservaId, 'c1');
        assert(ofertas.deUsuario(ofertas.obtener(o.id), A).quedan === 1, 'un ticket abierto ocupa una de sus compras');
        assert(ofertas.confirmarCanal('c1')?.userId === A, 'el pago la convierte en venta');
        assert(ofertas.confirmarCanal('c1') === null, 'confirmar dos veces no cuenta dos');
        assert(ofertas.liberarCanal('c1') === null && ofertas.obtener(o.id).ventas.length === 1, 'y borrar el ticket pagado no quita la venta');
        r1 = ofertas.reservar(o.id, A);
        ofertas.asignarCanal(o.id, r1.reservaId, 'c2');
        assert(ofertas.reservar(o.id, A).motivo === 'limite_reserva', 'no pasa de su límite contando el ticket abierto');
        assert(ofertas.reservar(o.id, B).ok, 'otra persona sí puede');
        assert(ofertas.reservar(o.id, 'c').motivo === 'agotada_ahora', 'con todas las plazas apartadas, agotada por ahora');
        ofertas.liberarCanal('c2');
        assert(ofertas.reservar(o.id, 'c').ok, 'un ticket cerrado sin pagar devuelve la plaza');
        assert(ofertas.puedeComprar(ofertas.obtener(o.id), A, o.fin + 1).motivo === 'terminada', 'pasada la hora no se vende');
        assert(ofertas.puedeComprar(null, A).motivo === 'terminada', 'ni una que no existe');

        // Las ya confirmadas cuentan para siempre.
        limpiar();
        o = ofertas.crear(base({ limite: 1 }));
        r1 = ofertas.reservar(o.id, A);
        ofertas.asignarCanal(o.id, r1.reservaId, 'c1');
        ofertas.confirmarCanal('c1');
        assert(ofertas.reservar(o.id, A).motivo === 'limite', 'con su límite usado no compra más');
        // Pago confirmado después de terminar: el ticket se abrió a tiempo.
        r1 = ofertas.reservar(o.id, B);
        ofertas.asignarCanal(o.id, r1.reservaId, 'c2');
        ofertas.cerrar(o.id, 'tiempo');
        assert(ofertas.confirmarCanal('c2')?.userId === B, 'un ticket abierto a tiempo se puede pagar después');
        assert(ofertas.cerrar(o.id, 'owner') === false, 'cerrar dos veces no hace nada');
        assert(!ofertas.extender(o.id, HORA), 'una terminada no se extiende');

        // ── Arranque ─────────────────────────────────────────────────────────
        limpiar();
        o = ofertas.crear(base());
        for (const [u, c] of [[A, 't1'], [B, 'borrado'], ['c', null]]) {
            const r = ofertas.reservar(o.id, u);
            if (c) ofertas.asignarCanal(o.id, r.reservaId, c);
        }
        let d = mundoDiscord();
        d.client.guilds.cache.get(config.GUILD_ID).channels.cache = new Map();
        clearInterval(panel.iniciar(d.client));
        assert(ofertas.usadas(ofertas.obtener(o.id)) === 3, 'sin canales cargados no se suelta ninguna plaza');
        d = mundoDiscord();
        clearInterval(panel.iniciar(d.client));
        assert(ofertas.usadas(ofertas.obtener(o.id)) === 1, 'al arrancar se sueltan las de tickets que ya no existen');

        // ── Crear: sólo el owner, con vista previa ───────────────────────────
        limpiar();
        d = mundoDiscord();
        const op = { sub: 'crear', robux: 3000, precio: 200, limite: 3, duracion: '2d', entrega: 'comunidad', nombre: 'Cyber Promo', stock: 10 };
        let it = interaccion(null, { userId: A, client: d.client, opciones: op, canal: d.canal });
        await flujo.handlePromocion(it);
        assert(/No tienes permiso/.test(textoDe(ultima(it))), 'un cliente no puede crear promociones');

        for (const [cambio, re, que] of [
            [{ precio: 359 }, /no es una promoción/, 'un precio que no rebaja nada'],
            [{ robux: 3001 }, /más cercana es \*\*3,0/, 'una cantidad que no se vende'],
            [{ duracion: 'mañana' }, /No entendí la duración/, 'una duración que no se entiende'],
            [{ stock: 2 }, /no puede ser menor/, 'un stock menor que el límite'],
            [{ imagen: { contentType: 'text/html', size: 1 } }, /PNG, JPG/, 'un adjunto que no es imagen'],
        ]) {
            it = interaccion(null, { userId: config.OWNER_ID, client: d.client, opciones: { ...op, ...cambio }, canal: d.canal });
            await flujo.handlePromocion(it);
            assert(re.test(textoDe(ultima(it))), `rechaza ${que}`);
        }

        it = interaccion(null, { userId: config.OWNER_ID, client: d.client, opciones: { ...op, mencion: { id: config.GUILD_ID } }, canal: d.canal });
        await flujo.handlePromocion(it);
        const previa = ultima(it);
        assert(/Vista previa/.test(textoDe(previa)) && /~~\$359 MXN~~/.test(textoDe(previa)) && /\*\*\$159 MXN\*\* \(\*\*44%\*\*\)/.test(textoDe(previa)),
            'la vista previa enseña precio normal y ahorro');
        assert(previa.allowedMentions.parse.length === 0, 'la vista previa no menciona a nadie');
        assert(d.enviados.length === 0 && ofertas.todas().length === 0, 'nada se publica todavía');
        const pub = botonesDe(previa).find(b => b.custom_id?.startsWith('prm_pub:')).custom_id;

        it = interaccion(pub, { userId: A, client: d.client });
        await handleButton(it);
        assert(d.enviados.length === 0, 'otra persona no puede pulsar Publicar');

        await handleButton(interaccion(pub, { userId: config.OWNER_ID, client: d.client }));
        await handleButton(interaccion(pub, { userId: config.OWNER_ID, client: d.client }));
        assert(d.enviados.length === 1 && ofertas.todas().length === 1, 'Publicar publica una sola vez');
        const pubd = d.enviados[0].p;
        assert(pubd.allowedMentions.parse[0] === 'everyone', 'la publicación sí menciona a @everyone');
        let txt = textoDe(pubd);
        assert(/Cyber Promo/.test(txt) && /3,000 Robux por \$200 MXN/.test(txt) && /3 compras por usuario/.test(txt) && /10 de 10/.test(txt) && /<t:\d+:R>/.test(txt),
            'con nombre, precio, límite, plazas y cuenta atrás');
        assert(logs.some(l => l[0] === 'promociones' && /Promoción creada/.test(l[1]) && l[2].parse.length === 0), 'y queda en el registro');

        // Si no se puede publicar, no queda una promoción invisible.
        it = interaccion(null, { userId: config.OWNER_ID, client: d.client, opciones: op, canal: d.canal });
        await flujo.handlePromocion(it);
        const rota = { channels: { fetch: async () => ({ id: 'x', send: async () => { throw new Error('Missing Access'); } }), cache: new Map() }, guilds: { cache: new Map() } };
        const p2 = botonesDe(ultima(it)).find(b => b.custom_id?.startsWith('prm_pub:')).custom_id;
        it = interaccion(p2, { userId: config.OWNER_ID, client: rota });
        const errOrig = console.error; console.error = () => {};
        await handleButton(it);
        console.error = errOrig;
        assert(ofertas.todas().length === 1 && /No se pudo publicar/.test(textoDe(ultima(it))), 'si falla al publicar, no queda creada');

        // ── Compra completa ──────────────────────────────────────────────────
        const id = ofertas.todas()[0].id;
        fidelidad.estado = () => ({ progreso: 2, disponibles: 1, total: 5 });
        fidelidad.tieneDescuento = () => true;

        it = interaccion(`prm_buy:${id}`, { client: d.client });
        await handleButton(it);
        const modal = it.modal?.toJSON();
        assert(modal?.custom_id === `prm_modal:${id}` && modal.components.length === 1, 'el botón pide sólo el usuario de Roblox');

        it = interaccion(`prm_modal:${id}`, { client: d.client, campos: { usuario_roblox: 'nadie' } });
        await handleModal(it);
        assert(/No existe ningún usuario/.test(textoDe(ultima(it))), 'un usuario inexistente no sigue');

        const confirmar = async () => {
            const m = interaccion(`prm_modal:${id}`, { client: d.client, campos: { usuario_roblox: 'kreekcraft' } });
            await handleModal(m);
            return { m, token: botonesDe(ultima(m)).find(b => b.custom_id?.startsWith('compra_ok:'))?.custom_id.split(':')[1] };
        };
        let { m, token } = await confirmar();
        txt = textoDe(ultima(m));
        assert(/Cyber Promo/.test(txt) && /200 MXN/.test(txt) && /ahorras \*\*\$159 MXN\*\*/.test(txt), 'la confirmación enseña la promoción');
        assert(!botonesDe(ultima(m)).some(b => b.custom_id?.startsWith('compra_desc:')), 'sin ofrecer la fidelidad');
        assert(/no se combina con promociones/.test(txt), 'y lo explica');
        assert(ofertas.usadas(ofertas.obtener(id)) === 0, 'confirmar la cuenta todavía no aparta plaza');

        // Botón de fidelidad falsificado: se abre sin él.
        await handleButton(interaccion(`compra_desc:${token}`, { client: d.client }));
        assert(creados.length === 1 && !creados[0].pedido.descuentoFidelidad, 'un compra_desc falsificado no aplica fidelidad');
        assert(creados[0].pedido.promoId === id, 'el ticket sabe de qué promoción es');
        const resumen = textoDe(creados[0].enviados[0]);
        assert(resumen.match(/Precio final a pagar\*\*\n```\$([^`]+) MXN```/)?.[1] === '200', 'el registro de pedidos lee $200');
        assert(/Robux a recibir\*\*\n```3,000 Robux```/.test(resumen) && /Precio original\*\*\n```\$359 MXN```/.test(resumen), 'con los Robux y el precio normal');
        assert(ofertas.usadas(ofertas.obtener(id)) === 1, 'abrir el ticket aparta la plaza');

        // Pago confirmado por el camino real.
        const pagado = await panel.alConfirmarPago(d.client, 't1');
        assert(pagado?.nombre === 'Cyber Promo' && ofertas.obtener(id).ventas.length === 1, 'el pago la cuenta como venta');
        await panel.actualizar(d.client, id);
        assert(/9 de 10/.test(textoDe(d.enviados[0].msg.ediciones.at(-1))), 'y la tarjeta baja a 9 plazas');
        assert(d.enviados[0].msg.ediciones.every(e => e.allowedMentions.parse.length === 0), 'las ediciones no vuelven a mencionar');

        // Ticket cerrado sin pagar.
        ({ token } = await confirmar());
        await handleButton(interaccion(`compra_ok:${token}`, { client: d.client }));
        assert(ofertas.usadas(ofertas.obtener(id)) === 2, 'segundo ticket apartado');
        panel.alBorrarCanal(d.client, 't2');
        assert(ofertas.usadas(ofertas.obtener(id)) === 1, 'cerrado sin pagar, vuelve la plaza');

        // Fallo creando el canal: la plaza vuelve.
        ({ token } = await confirmar());
        const crearBien = tickets.createTicket;
        tickets.createTicket = async () => { throw new Error('Discord caído'); };
        console.error = () => {};
        await handleButton(interaccion(`compra_ok:${token}`, { client: d.client }));
        console.error = errOrig;
        tickets.createTicket = crearBien;
        assert(ofertas.usadas(ofertas.obtener(id)) === 1, 'si el ticket no se crea, la plaza vuelve');

        // Ticket ya abierto y apartado apagado.
        abierto = true;
        it = interaccion(`prm_buy:${id}`, { client: d.client });
        await handleButton(it);
        assert(!it.modal && /Ya tienes un ticket/.test(textoDe(ultima(it))), 'con un ticket abierto no se puede');
        abierto = false;
        apartados.disponible = x => x !== 'comprar';
        it = interaccion(`prm_buy:${id}`, { client: d.client });
        await handleButton(it);
        assert(!it.modal && /no están disponibles/.test(textoDe(ultima(it))), 'con el apartado apagado tampoco');
        apartados.disponible = orig.disponible;

        // Termina con la confirmación abierta.
        ({ token } = await confirmar());
        await panel.terminar(d.client, id, 'owner', config.OWNER_ID);
        const antes = creados.length;
        it = interaccion(`compra_ok:${token}`, { client: d.client });
        await handleButton(it);
        assert(creados.length === antes && /ya terminó/.test(textoDe(ultima(it))), 'si termina mientras confirma, no se abre');
        const fin = d.enviados[0].msg.ediciones.at(-1);
        assert(/Promoción terminada/.test(textoDe(fin)) && botonesDe(fin)[0].disabled && !/@everyone/.test(textoDe(fin)),
            'la tarjeta pasa a terminada, con el botón apagado');

        // Lista y autocompletado.
        assert(/No hay promociones activas/.test(flujo.__test.buildLista()) && /\*\*\$200 MXN\*\*/.test(flujo.__test.buildLista()), 'la lista enseña las ventas y lo ingresado');

        // Caducidad automática y agotada.
        limpiar();
        const v1 = ofertas.crear(base({ duracion: HORA }));
        await panel.revisar(d.client, Date.now() + HORA + 1);
        assert(ofertas.obtener(v1.id).motivo === 'tiempo', 'a su hora se cierra sola');
        const v2o = ofertas.crear(base({ stock: 1, limite: 1 }));
        const rv = ofertas.reservar(v2o.id, A);
        ofertas.asignarCanal(v2o.id, rv.reservaId, 'z');
        await panel.alConfirmarPago(d.client, 'z');
        await panel.revisar(d.client);
        assert(ofertas.obtener(v2o.id).motivo === 'agotada', 'vendida la última, se cierra por agotada');

        // Gamepass y Plus llegan a su propio ticket con el precio de promoción.
        for (const [entrega, re] of [['gamepass', /^robux-gamepass-/], ['plus', /plus/]]) {
            limpiar(); pendientes._reset();
            const n = ofertas.normalDe(entrega, 3000);
            const of = ofertas.crear(base({ entrega, normal: n.normal }));
            it = interaccion(`prm_modal:${of.id}`, { client: d.client, campos: { usuario_roblox: 'kreekcraft' } });
            await handleModal(it);
            const ids = botonesDe(ultima(it)).map(b => b.custom_id);
            assert(!ids.some(i => i.startsWith('compra_cambiar:')), `${entrega}: no se puede cambiar el modo`);
            const tk = ids.find(i => i.startsWith('compra_ok:')).split(':')[1];
            // "Cambiar el tax" falsificado no toca el precio.
            const falso = interaccion(`compra_tax:${tk}:no`, { client: d.client });
            await compra.handleCompraButton(falso);
            await handleButton(interaccion(`compra_ok:${tk}`, { client: d.client }));
            const ch = creados.at(-1);
            const res = textoDe(ch.enviados[0]);
            assert(re.test(ch.name) && /Precio final a pagar\*\*\n```\$200 MXN```/.test(res) && /Robux a recibir\*\*\n```3,000 Robux```/.test(res),
                `${entrega}: su ticket, 3.000 Robux por $200`);
        }
    } finally {
        Object.assign(roblox, { getUserByUsername: orig.getUserByUsername, getHeadshot: orig.getHeadshot });
        Object.assign(tickets, { createTicket: orig.createTicket, hasActiveTicket: orig.hasActiveTicket });
        Object.assign(fidelidad, { estado: orig.estado, tieneDescuento: orig.tiene });
        communityStatus.buildCommunitySummary = orig.resumen;
        logCanales.enviar = orig.enviar;
        apartados.disponible = orig.disponible;
        limpiar();
        pendientes._reset();
    }

    return finish();
};
