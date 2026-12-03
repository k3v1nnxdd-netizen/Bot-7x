'use strict';

// ── /rebaja ───────────────────────────────────────────────────────────────────
//
// Lo que no puede romperse:
//
//   1. NADIE SE CONFUNDE DE COMUNIDAD: la tarjeta, la confirmación y el ticket
//      dicen que la rebaja es SOLO para esa comunidad, y el ticket se llama
//      rebaja-<comunidad>-NNNN.
//   2. SIN LOS DÍAS EN ESA COMUNIDAD NO HAY TICKET.
//   3. NUNCA COBRA DE MÁS: en todo su rango es más barata que la tabla.
//   4. EL TOPE SE CUMPLE contando lo apartado en tickets abiertos, y un ticket
//      sin pagar lo devuelve.
//   5. EL REGISTRO DE PEDIDOS LEE EL PRECIO DE LA REBAJA.

const { createSuite } = require('./testHarness');
const config = require('../../config');
const roblox = require('../../src/roblox/client');
const tickets = require('../../utils/tickets');
const groupMembership = require('../../utils/groupMembership');
const groupActive = require('../../utils/groupActive');
const fidelidad = require('../../utils/fidelidad');
const pendientes = require('../../utils/pedidosPendientes');
const logCanales = require('../../utils/logCanales');
const spam = require('../../utils/spam');
const rebajas = require('../../utils/rebajas');
const panel = require('../../utils/rebajaPanel');
const flujo = require('../../handlers/rebajaFlow');
const { handleButton } = require('../../handlers/buttons');
const { handleModal } = require('../../handlers/modals');

const A = '777000111222333444';
const B = '777000111222333555';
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
        it.respond = async lista => { it.opciones = lista; };
    }
    return it;
}
const ultima = it => it.respuestas.at(-1);
const limpiar = () => rebajas.__test.save({ seq: 0, rebajas: {} });

module.exports = async function run() {
    const { assert, finish } = createSuite('rebajas');

    const orig = {
        getUserByUsername: roblox.getUserByUsername, getHeadshot: roblox.getHeadshot,
        createTicket: tickets.createTicket, hasActiveTicket: tickets.hasActiveTicket,
        check: groupMembership.checkMembership, activa: groupActive.isActive,
        enviar: logCanales.enviar, estado: fidelidad.estado,
    };
    const logs = [];
    logCanales.enviar = async (g, tipo, p) => { logs.push([tipo, p.content]); };
    roblox.getUserByUsername = async n => {
        const u = { kreekcraft: { id: 1402, name: 'KreekCraft' }, nuevo: { id: 77, name: 'Nuevo' }, fuera: { id: 78, name: 'Fuera' }, caido: { id: 79, name: 'Caido' } }[n.toLowerCase()];
        if (!u) throw new Error('not_found');
        return { ...u, displayName: u.name };
    };
    roblox.getHeadshot = async () => 'https://tr.rbxcdn.com/h.png';
    groupMembership.checkMembership = async (clave, username) => {
        if (username === 'Caido') throw new Error('timeout');
        if (username === 'Fuera') return { isMember: false, days: null };
        return { isMember: true, days: username === 'Nuevo' ? 1 : 30 };
    };
    let enviando = true;
    groupActive.isActive = () => enviando;
    fidelidad.estado = () => ({ progreso: 2, disponibles: 1, total: 5 });

    const creados = [];
    let abierto = false;
    tickets.hasActiveTicket = async () => abierto;
    tickets.createTicket = async (guild, userId, type, name, pedido) => {
        const ch = { id: `t${creados.length + 1}`, name, type, pedido, enviados: [], send: async p => { ch.enviados.push(p); return { id: 'm' }; }, toString: () => '<#t>' };
        creados.push(ch);
        return ch;
    };

    try {
        // ── Precios y rango ──────────────────────────────────────────────────
        assert(rebajas.precioDe(110, 2500) === 275, '$110 por 1,000 → 2,500 cuestan $275');
        assert(rebajas.errorRango(110, 500, 10000) === null && rebajas.errorRango(200, 500, 30000) === null,
            'el precio lo decide el owner: no se bloquea aunque la tabla sea más barata');
        assert(rebajas.noMasBaratas(110, 500, 10000).primera === 6700 && rebajas.noMasBaratas(110, 500, 6600).n === 0,
            'pero se sabe desde dónde no sale más barato (para avisar)');
        assert(rebajas.ahorra(110, 1000) && !rebajas.ahorra(110, 7000), '1,000 sí ahorra, 7,000 no');
        assert(rebajas.errorRango(100, 550, 1000) !== null && rebajas.errorRango(100, 100, 1000) !== null, 'mínimo de 100 en 100 y no menor que el de la tabla');
        for (const [t, n] of [['2500', 2500], ['2,500', 2500], ['2.500', 2500], ['3k', 3000], ['2.5k', 2500], ['2500 ', 2500]]) {
            assert(rebajas.parseCantidad(t) === n, `"${t}" se entiende como ${n}`);
        }
        assert(rebajas.parseCantidad('mucho') === null, 'texto que no es número no se adivina');

        // ── Tope y apartados ─────────────────────────────────────────────────
        limpiar();
        let r = rebajas.crear({ grupo: 'cocos', nombre: 'R', precio1k: 100, min: 500, max: 5000, tope: 3000, creadaPor: 'x' });
        assert(/mínimo/.test(rebajas.errorCantidad(r, 400)) && /de \*\*100\*\* en/.test(rebajas.errorCantidad(r, 2550)) && /máximo/.test(rebajas.errorCantidad(r, 6000)),
            'la cantidad respeta mínimo, máximo y pasos de 100');
        let x = rebajas.reservar(r.id, A, 2000);
        rebajas.asignarCanal(r.id, x.reservaId, 'c1');
        assert(rebajas.disponibles(rebajas.obtener(r.id)) === 1000, 'un ticket abierto aparta sus Robux del tope');
        assert(/quedan \*\*1,000\*\*/.test(rebajas.reservar(r.id, B, 1500).error ?? ''), 'no se aparta más de lo que queda');
        assert(rebajas.confirmarCanal('c1')?.robux === 2000 && rebajas.confirmarCanal('c1') === null, 'el pago lo cuenta una sola vez');
        x = rebajas.reservar(r.id, B, 1000);
        rebajas.asignarCanal(r.id, x.reservaId, 'c2');
        assert(rebajas.puedeComprar(rebajas.obtener(r.id)).motivo === 'agotada_ahora', 'todo apartado: agotada por ahora');
        rebajas.liberarCanal('c2');
        assert(rebajas.puedeComprar(rebajas.obtener(r.id)).ok, 'ticket cerrado sin pagar: vuelve');
        x = rebajas.reservar(r.id, B, 1000);
        rebajas.asignarCanal(r.id, x.reservaId, 'c3');
        rebajas.confirmarCanal('c3');
        let d = mundoDiscord();
        await panel.revisar(d.client);
        assert(rebajas.obtener(r.id).motivo === 'agotada', 'vendido el tope, se cierra sola');

        // ── Crear: vista previa y publicar ───────────────────────────────────
        limpiar();
        d = mundoDiscord();
        const op = { sub: 'crear', comunidad: 'cocos', precio_1k: 110, tope: 50000 };
        let it = interaccion(null, { userId: A, client: d.client, opciones: op, canal: d.canal });
        await flujo.handleRebaja(it);
        assert(/permiso/.test(textoDe(ultima(it))), 'un cliente no puede crear rebajas');

        it = interaccion(null, { userId: config.OWNER_ID, client: d.client, opciones: op, canal: d.canal });
        await flujo.handleRebaja(it);
        let t = textoDe(ultima(it));
        assert(/Vista previa/.test(t) && /Desde \*\*6,700\*\* Robux/.test(t) && /Se publica igual/.test(t),
            'aunque en algunas cantidades no sea más barata, deja crearla y solo avisa');
        assert(d.enviados.length === 0, 'nada se publica todavía');
        const pub = botonesDe(ultima(it)).find(b => b.custom_id?.startsWith('rbj_pub:')).custom_id;
        await handleButton(interaccion(pub, { userId: config.OWNER_ID, client: d.client }));
        assert(d.enviados.length === 1, 'Publicar la publica');
        const id = rebajas.todas()[0].id;
        t = textoDe(d.enviados[0].p);
        assert(/\$110 MXN por cada 1,000 Robux/.test(t) && /Solo recibiendo desde \*\*Coco's Scoops Studios\*\*/.test(t), 'la tarjeta dice precio y comunidad');
        assert(/SOLO para Coco's Scoops Studios/.test(t) && /No aplica a .*7x Community's/.test(t), 'y que no aplica a las demás comunidades');
        assert(/\*\*1,000\*\* Robux → \*\*\$110 MXN\*\* ~~\$133~~/.test(t), 'con ejemplos y su precio normal tachado');
        assert(/3 días/.test(t) && /de 500 a 10,000/.test(t) && /50,000 Robux/.test(t), 'requisito, cantidades y disponibles');
        assert(logs.some(l => /Rebaja creada/.test(l[1])), 'y queda en el registro');

        it = interaccion(null, { userId: config.OWNER_ID, client: d.client, opciones: { ...op, precio_1k: 100 }, canal: d.canal });
        await flujo.handleRebaja(it);
        assert(/Ya hay una rebaja activa/.test(textoDe(ultima(it))), 'no deja dos rebajas a la vez en la misma comunidad');

        // ── Compra ───────────────────────────────────────────────────────────
        it = interaccion(`rbj_buy:${id}`, { client: d.client });
        await handleButton(it);
        const modal = it.modal?.toJSON();
        assert(modal?.custom_id === `rbj_modal:${id}` && modal.components.length === 2, 'el botón pide usuario y cantidad');

        const enviar = async (usuario, cantidad) => {
            const m = interaccion(`rbj_modal:${id}`, { client: d.client, campos: { usuario_roblox: usuario, cantidad_robux: cantidad } });
            await handleModal(m);
            return m;
        };
        it = await enviar('kreekcraft', '20000');
        assert(/máximo de esta rebaja/.test(textoDe(ultima(it))), 'más del máximo no');
        it = await enviar('kreekcraft', '7000');
        t = textoDe(ultima(it));
        assert(/7,000 Robux\*\* por \*\*\$770 MXN/.test(t) && !/ahorras/.test(t) && !/~~/.test(t),
            'una cantidad donde no ahorra: se vende a su precio, sin tachado ni "ahorras"');
        await handleButton(interaccion(botonesDe(ultima(it)).find(b => b.custom_id?.startsWith('compra_no:')).custom_id, { client: d.client }));
        it = await enviar('fuera', '1000');
        assert(/no está en \*\*Coco's Scoops Studios\*\*/.test(textoDe(ultima(it))) && /Únete aquí/.test(textoDe(ultima(it))), 'quien no está en la comunidad no sigue, y se le dice dónde unirse');
        it = await enviar('nuevo', '1000');
        assert(/lleva \*\*1 día\*\*/.test(textoDe(ultima(it))) && /Vuelve en \*\*2 días\*\*/.test(textoDe(ultima(it))), 'sin los 3 días tampoco, con lo que le falta');
        assert(pendientes._tamano() === 0, 'y no queda ningún pedido esperando');

        it = await enviar('caido', '1000');
        assert(/no se pudo comprobar tus días/.test(textoDe(ultima(it))) && botonesDe(ultima(it)).some(b => b.custom_id?.startsWith('compra_ok:')),
            'si Roblox no contesta, se deja seguir avisando');
        await handleButton(interaccion(botonesDe(ultima(it)).find(b => b.custom_id?.startsWith('compra_no:')).custom_id, { client: d.client }));

        it = await enviar('kreekcraft', '2.5k');
        t = textoDe(ultima(it));
        assert(/2,500 Robux\*\* por \*\*\$275 MXN/.test(t) && /~~\$325~~/.test(t) && /ahorras \*\*\$50 MXN\*\*/.test(t), 'la confirmación: 2,500 por $275 en vez de $325');
        assert(/solo se envía desde \*\*Coco's Scoops Studios\*\*/.test(t) && /Llevas \*\*30 días\*\*/.test(t), 'dice desde dónde se envía y que cumple');
        assert(!botonesDe(ultima(it)).some(b => b.custom_id?.startsWith('compra_desc:')), 'sin ofrecer la fidelidad');
        const tok = botonesDe(ultima(it)).find(b => b.custom_id?.startsWith('compra_ok:')).custom_id;
        await handleButton(interaccion(tok, { client: d.client }));
        const ch = creados.at(-1);
        assert(/^rebaja-cocos-\d{4}$/.test(ch.name) && ch.type === 'comprar', `ticket propio: ${ch.name}`);
        assert(ch.pedido.rebajaId === id && ch.pedido.modo === 'comunidad', 'el ticket sabe de qué rebaja es');
        const res = textoDe(ch.enviados[0]);
        assert(res.match(/Precio final a pagar\*\*\n```\$([^`]+) MXN```/)?.[1] === '275', 'el registro de pedidos lee $275');
        assert(/Robux a recibir\*\*\n```2,500 Robux```/.test(res) && /Rebaja — Rebaja en Coco's/.test(res), 'con los Robux y la rebaja');
        assert(/se envía \*\*solo desde Coco's Scoops Studios\*\*/.test(res), 'el ticket dice que solo se envía desde ahí');
        assert(rebajas.apartados(rebajas.obtener(id)) === 2500, 'abrir el ticket aparta los 2,500');

        const v = await panel.alConfirmarPago(d.client, ch.id);
        assert(v?.precio === 275 && rebajas.ingresos(rebajas.obtener(id)) === 275, 'el pago cuenta la venta y lo ingresado');
        await panel.actualizar(d.client, id);
        assert(/47,500 Robux/.test(textoDe(d.enviados[0].msg.ediciones.at(-1))), 'y la tarjeta baja los disponibles');

        // Comunidad apagada.
        enviando = false;
        it = interaccion(`rbj_buy:${id}`, { client: d.client });
        await handleButton(it);
        assert(!it.modal && /no está enviando Robux/.test(textoDe(ultima(it))), 'con la comunidad apagada no se compra');
        enviando = true;

        // ── Gestión ──────────────────────────────────────────────────────────
        it = interaccion(null, { userId: config.OWNER_ID, client: d.client, opciones: { sub: 'pausar', rebaja: id } });
        await flujo.handleRebaja(it);
        assert(rebajas.obtener(id).pausada && /Rebaja pausada/.test(textoDe(ultima(it))), '/rebaja pausar');
        it = interaccion(`rbj_buy:${id}`, { client: d.client });
        await handleButton(it);
        assert(!it.modal && /en pausa/.test(textoDe(ultima(it))), 'en pausa nadie compra');
        await handleButton(interaccion(`rbj_adm:reanudar:${id}`, { userId: config.OWNER_ID, client: d.client }));
        assert(!rebajas.obtener(id).pausada, 'Reanudar desde el panel');

        it = interaccion(null, { userId: config.OWNER_ID, client: d.client, opciones: { sub: 'quitar', rebaja: id } });
        await flujo.handleRebaja(it);
        assert(/¿Quitar/.test(textoDe(ultima(it))) && !rebajas.obtener(id).quitada, 'quitar pide confirmación');
        d.enviados[0].msg.delete = async () => { d.enviados[0].msg.borrada = true; };
        await handleButton(interaccion(botonesDe(ultima(it)).find(b => b.custom_id?.startsWith('rbj_ok:')).custom_id, { userId: config.OWNER_ID, client: d.client }));
        assert(d.enviados[0].msg.borrada && rebajas.obtener(id).quitada, 'y al confirmar borra la publicación');
        assert(/Retirada/.test(flujo.__test.buildLista()) && /\$275 MXN/.test(flujo.__test.buildLista()), 'la lista la guarda con sus ventas');
    } finally {
        Object.assign(roblox, { getUserByUsername: orig.getUserByUsername, getHeadshot: orig.getHeadshot });
        Object.assign(tickets, { createTicket: orig.createTicket, hasActiveTicket: orig.hasActiveTicket });
        groupMembership.checkMembership = orig.check;
        groupActive.isActive = orig.activa;
        logCanales.enviar = orig.enviar;
        fidelidad.estado = orig.estado;
        limpiar();
        pendientes._reset();
    }

    return finish();
};
