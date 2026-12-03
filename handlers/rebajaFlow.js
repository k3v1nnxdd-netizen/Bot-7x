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
// Se pide al usarlo y no aquí arriba: así siempre es el módulo cargado ahora
// (los tests de groupStatus lo recargan desde cero).
const enviaDesde = clave => require('../utils/groupActive').isActive(clave);
const groupMembership = require('../utils/groupMembership');
const roblox = require('../src/roblox/client');
const v2 = require('../utils/panelV2');
const rebajas = require('../utils/rebajas');
const panel = require('../utils/rebajaPanel');
const compra = require('./compraFlow');
const { descargarImagen } = require('./promocionFlow');
const { MIN, MAX } = require('../data/prices');

// ── /rebaja ───────────────────────────────────────────────────────────────────
//
//   crear      → vista previa privada → Publicar.
//   lista      → todas, con Robux vendidos, apartados e ingresos.
//   gestionar  → panel con Pausar/Reanudar, Terminar y Quitar.
//   pausar · reanudar · terminar · quitar → lo mismo, directo.
//
// La compra va por el camino de siempre (compraFlow): misma confirmación de
// cuenta y mismas etiquetas en el ticket, así que el registro de pedidos y el
// ranking la cuentan igual. Lo que cambia es que antes de confirmar se exige
// cumplir los días en ESA comunidad: si no puede recibir desde ella, no hay
// ticket.

const fmt = n => Number(n).toLocaleString('es-MX');
const s = n => (n === 1 ? '' : 's');
const seg = ms => Math.floor(ms / 1000);
const E = panel.E;
const SI = '<:true:1501213776878501899>';

const BORRADOR_TTL_MS = 15 * 60_000;
const borradores = new Map();

async function handleRebaja(interaction) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para usar este comando.', ephemeral: true });
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'crear') return onCrear(interaction);
    if (sub === 'lista') return safeReply(interaction, { ...v2.tarjetaPayload({ color: 0x2B2D31, texto: buildLista() }), ephemeral: true });
    if (sub === 'gestionar') return onGestionar(interaction);
    if (sub === 'pausar' || sub === 'reanudar') return onPausarReanudar(interaction, sub);
    if (sub === 'terminar' || sub === 'quitar') return onPedirConfirmacion(interaction, sub);
}

// ── crear ─────────────────────────────────────────────────────────────────────

async function onCrear(interaction) {
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;
    const error = texto => safeEditReply(interaction, { content: `❌ ${texto}` });

    const op = interaction.options;
    const clave = op.getString('comunidad');
    const g = rebajas.grupo(clave);
    if (!g) return error('Esa comunidad no está configurada en el bot.');

    const precio1k = op.getInteger('precio_1k');
    const min = op.getInteger('minimo') ?? MIN;
    const max = op.getInteger('maximo') ?? Math.max(min, Math.min(MAX, 10000));
    const errRango = rebajas.errorRango(precio1k, min, max);
    if (errRango) return error(errRango);

    // El precio lo decides tú: si en algunas cantidades no sale más barato que
    // la tabla, solo se avisa en la vista previa.
    const caras = rebajas.noMasBaratas(precio1k, min, max);
    const ajuste = caras.n
        ? `Desde **${fmt(caras.primera)}** Robux hay cantidades en las que $${fmt(precio1k)} por 1,000 sale igual o más caro que el precio normal. Se publica igual; en esas cantidades no se enseña precio tachado ni ahorro.`
        : null;

    const tope = op.getInteger('tope');
    if (tope !== null && tope < min) return error(`El tope (**${fmt(tope)}**) no alcanza ni para la compra mínima (**${fmt(min)}**).`);

    const yaHay = rebajas.todas().find(r => rebajas.activa(r) && r.grupo === clave);
    if (yaHay) {
        return error(`Ya hay una rebaja activa en **${g.label}** (#${yaHay.id} · $${fmt(yaHay.precio1k)} por 1,000). ` +
            'Termínala o quítala antes de crear otra: dos precios a la vez para la misma comunidad confundirían a la gente.');
    }

    const elegido = op.getChannel('canal');
    const canal = elegido ? await interaction.client.channels.fetch(elegido.id).catch(() => null) : interaction.channel;
    if (typeof canal?.send !== 'function') return error('No puedo escribir en ese canal.');

    let imagen = null;
    const adjunto = op.getAttachment('imagen');
    if (adjunto) {
        const r = await descargarImagen(adjunto);
        if (!r.ok) return error(r.error);
        imagen = r;
    }

    const rol = op.getRole('mencion');
    const datos = {
        grupo: clave,
        nombre: (op.getString('nombre') ?? '').trim().replace(/\s+/g, ' ') || `Rebaja en ${g.label}`,
        precio1k, min, max, tope,
        mencion: !rol ? null : rol.id === interaction.guild?.id ? 'everyone' : rol.id,
        creadaPor: interaction.user.id,
    };

    limpiarBorradores();
    const token = crypto.randomBytes(8).toString('hex');
    borradores.set(token, { datos, imagen, canalId: canal.id, userId: interaction.user.id, expira: Date.now() + BORRADOR_TTL_MS });
    await safeEditReply(interaction, vistaPrevia(token, datos, imagen, canal.id, ajuste));
}

function vistaPrevia(token, datos, imagen, canalId, ajuste = null) {
    const muestra = { ...datos, id: '0', pausada: null, cerrada: null, reservas: {}, ventas: [] };
    const nombreImg = imagen ? `rebaja-previa.${imagen.ext}` : null;

    const avisos = ajuste ? [`${E.alert} ${ajuste}`] : [];
    if (!enviaDesde(datos.grupo)) {
        avisos.push(`${E.alert} **${rebajas.grupo(datos.grupo).label}** está **apagada** (no está enviando Robux): nadie podrá comprar hasta que la actives.`);
    }
    if (datos.tope === null) {
        avisos.push(`${E.alert} Sin tope: se puede vender sin límite de Robux. Con la opción \`tope\` pones lo que tiene la comunidad en fondos.`);
    }

    const resumen = v2.tarjeta({
        color: 0xFFA500,
        texto: [
            '## 👁️ Vista previa',
            `Así se publicará en <#${canalId}>${datos.mencion ? `, mencionando a ${datos.mencion === 'everyone' ? '**@everyone**' : `<@&${datos.mencion}>`}` : ', sin mencionar a nadie'}.`,
            '',
            `${E.point} El ticket se llamará \`rebaja-${datos.grupo}-0001\` y dirá que solo se envía desde esa comunidad.`,
            `${E.point} Antes de abrirlo se comprueba que el cliente cumpla los **${groupMembership.diasMinimos(datos.grupo)} días** en ella.`,
            `${E.point} Dura hasta que la termines o la quites${datos.tope === null ? '' : `, o hasta vender **${fmt(datos.tope)}** Robux`}.`,
            ...(avisos.length ? ['', ...avisos] : []),
        ].join('\n'),
        filas: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`rbj_pub:${token}`).setLabel('Publicar').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`rbj_no:${token}`).setLabel('Descartar').setStyle(ButtonStyle.Secondary),
        )],
    });

    return {
        flags: MessageFlags.IsComponentsV2,
        components: [panel.buildContainer(muestra, { muestra: true, imagen: nombreImg }), resumen],
        ...(imagen ? { files: [{ attachment: imagen.buffer, name: nombreImg }] } : {}),
        content: null,
        embeds: [],
        allowedMentions: { parse: [] },
    };
}

function limpiarBorradores(ahora = Date.now()) {
    for (const [t, b] of borradores) if (ahora > b.expira) borradores.delete(t);
}

const cerrarPrevia = (interaction, texto, color = 0x2B2D31) => safeEditReply(interaction, {
    ...v2.tarjetaPayload({ color, texto }), content: null, embeds: [], attachments: [],
});

async function onPublicar(interaction, token) {
    if (!esAdminDeInteraccion(interaction)) return safeReply(interaction, { content: '❌ No tienes permiso.', ephemeral: true });
    if (!await safeDeferUpdate(interaction)) return;

    limpiarBorradores();
    const b = borradores.get(token);
    borradores.delete(token);
    if (!b || b.userId !== interaction.user.id) {
        return cerrarPrevia(interaction, `${E.alert} **Esta vista previa caducó.** Usa \`/rebaja crear\` otra vez.`);
    }
    // Entre la vista previa y el clic pudo crearse otra en la misma comunidad.
    if (rebajas.todas().some(r => rebajas.activa(r) && r.grupo === b.datos.grupo)) {
        return cerrarPrevia(interaction, '❌ Ya hay otra rebaja activa en esa comunidad. No se publicó nada.');
    }

    const canal = await interaction.client.channels.fetch(b.canalId).catch(() => null);
    const r = rebajas.crear(b.datos);
    try {
        if (b.imagen) {
            const nombre = panel.guardarImagen(r.id, b.imagen.buffer, b.imagen.ext);
            rebajas.cambiar(r.id, x => { x.imagen = nombre; });
        }
        const msg = await panel.publicar(canal, rebajas.obtener(r.id));
        await cerrarPrevia(interaction,
            `## ✅ Rebaja publicada\n**#${r.id} · ${r.nombre}** en <#${canal.id}> · ${msg.url ?? ''}\n` +
            '-# Gestiónala con `/rebaja gestionar`.', 0x57F287);
    } catch (err) {
        rebajas.borrar(r.id);
        console.error('[rebaja] No se pudo publicar:', err);
        return cerrarPrevia(interaction, `❌ No se pudo publicar en ese canal: ${err.message}`);
    }

    await panel.registrar(interaction.client,
        `🏷️ **Rebaja creada** #${r.id} · ${r.nombre} · $${fmt(r.precio1k)} por 1,000 · solo ${panel.labelDe(r)} · ` +
        `de ${fmt(r.min)} a ${fmt(r.max)}${r.tope === null ? '' : ` · tope ${fmt(r.tope)} Robux`} · por <@${interaction.user.id}>`);
}

async function onDescartar(interaction, token) {
    if (!await safeDeferUpdate(interaction)) return;
    if (borradores.get(token)?.userId === interaction.user.id) borradores.delete(token);
    await cerrarPrevia(interaction, 'Rebaja descartada. No se publicó nada.');
}

// ── Gestión ───────────────────────────────────────────────────────────────────

const PUEDE = {
    terminar:  r => rebajas.activa(r),
    pausar:    r => rebajas.activa(r) && !r.pausada,
    reanudar:  r => rebajas.activa(r) && Boolean(r.pausada),
    quitar:    r => Boolean(r) && !r.quitada,
    gestionar: r => Boolean(r) && !r.quitada,
};

const NO_PUEDE = {
    terminar: 'ya terminó',
    pausar: 'ya está en pausa o terminó',
    reanudar: 'no está en pausa o ya terminó',
    quitar: 'ya se quitó',
    gestionar: 'ya se quitó',
};

function estadoTexto(r) {
    if (r.quitada) return `🗑️ **Retirada** <t:${seg(r.quitada)}:R>`;
    if (!rebajas.activa(r)) return `⏹️ **Terminada** <t:${seg(r.cerrada)}:R> · ${panel.MOTIVOS[r.motivo] ?? r.motivo}`;
    if (r.pausada) return `⏸️ **En pausa** desde <t:${seg(r.pausada)}:R>`;
    return `🟢 **Activa** desde <t:${seg(r.creada)}:R>`;
}

function lineaVentas(r) {
    const ap = rebajas.apartados(r);
    const disp = rebajas.disponibles(r);
    return `**${r.ventas.length}** venta${s(r.ventas.length)} · **${fmt(rebajas.vendidos(r))}** Robux · **$${fmt(rebajas.ingresos(r))} MXN**` +
        (ap ? ` · ${fmt(ap)} apartados en tickets` : '') +
        (disp === null ? '' : ` · quedan ${fmt(disp)} de ${fmt(r.tope)}`);
}

function buildLista() {
    const todas = rebajas.todas();
    const vivas = todas.filter(rebajas.activa);
    const pasadas = todas.filter(r => !rebajas.activa(r)).slice(0, 5);
    const linea = r => [
        `**#${r.id} · ${r.nombre}** — $${fmt(r.precio1k)} por 1,000 · solo ${panel.labelDe(r)}`,
        `${E.point} ${estadoTexto(r)}`,
        `${E.point} ${lineaVentas(r)}`,
    ].join('\n');
    return [
        '## 🏷️ Rebajas por comunidad',
        vivas.length ? `### Activas\n${vivas.map(linea).join('\n\n')}` : 'No hay rebajas activas.',
        ...(pasadas.length ? ['', `### Últimas terminadas\n${pasadas.map(linea).join('\n\n')}`] : []),
    ].join('\n').slice(0, 3900);
}

const boton = (id, label, emoji, estilo) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(estilo);

function buildGestion(r, aviso = null) {
    const viva = rebajas.activa(r);
    const texto = [
        `## 🏷️ #${r.id} · ${r.nombre}`,
        `**$${fmt(r.precio1k)} MXN por 1,000** · solo desde **${panel.labelDe(r)}** · de ${fmt(r.min)} a ${fmt(r.max)}`,
        '',
        `${E.point} **Estado:** ${estadoTexto(r)}`,
        `${E.point} **Ventas:** ${lineaVentas(r)}`,
        ...(r.canalId && !r.quitada ? [`${E.point} **Publicada en:** <#${r.canalId}>`] : []),
        ...(aviso ? ['', aviso] : []),
    ].join('\n');

    const botones = [];
    if (viva) {
        botones.push(r.pausada
            ? boton(`rbj_adm:reanudar:${r.id}`, 'Reanudar', '▶️', ButtonStyle.Success)
            : boton(`rbj_adm:pausar:${r.id}`, 'Pausar', '⏸️', ButtonStyle.Secondary));
        botones.push(boton(`rbj_adm:terminar:${r.id}`, 'Terminar', '⏹️', ButtonStyle.Danger));
    }
    if (!r.quitada) botones.push(boton(`rbj_adm:quitar:${r.id}`, 'Quitar', '🗑️', ButtonStyle.Danger));
    if (r.canalId && r.mensajeId && !r.quitada) {
        botones.push(new ButtonBuilder().setLabel('Ver publicación').setStyle(ButtonStyle.Link)
            .setURL(`https://discord.com/channels/${config.GUILD_ID}/${r.canalId}/${r.mensajeId}`));
    }

    return v2.tarjetaPayload({
        color: !viva ? 0x2B2D31 : r.pausada ? 0xFEE75C : 0x57F287,
        texto,
        filas: botones.length ? [new ActionRowBuilder().addComponents(botones)] : [],
    });
}

function buildConfirmar(r, accion) {
    const n = Object.keys(r.reservas).length;
    const tickets = n
        ? `Los **${n}** ticket${s(n)} abierto${s(n)} con esta rebaja conservan su precio y se pueden pagar.`
        : 'No hay tickets abiertos con esta rebaja.';
    const texto = accion === 'terminar'
        ? ['## ⏹️ ¿Terminar esta rebaja?', `**#${r.id} · ${r.nombre}**`, '',
            `${E.point} Nadie más podrá comprarla. La publicación se queda marcada como **terminada**.`, `${E.point} ${tickets}`, '',
            '-# No se puede deshacer. Si solo quieres detener las compras un rato, usa **Pausar**.']
        : ['## 🗑️ ¿Quitar esta rebaja?', `**#${r.id} · ${r.nombre}**`, '',
            `${E.point} Se **borra la publicación** del canal${rebajas.activa(r) ? ' y nadie más podrá comprarla' : ''}.`, `${E.point} ${tickets}`,
            `${E.point} Sus ventas siguen en \`/rebaja lista\`.`, '', '-# No se puede deshacer.'];
    return v2.tarjetaPayload({
        color: 0xED4245,
        texto: texto.join('\n'),
        filas: [new ActionRowBuilder().addComponents(
            boton(`rbj_ok:${accion}:${r.id}`, accion === 'terminar' ? 'Sí, terminarla' : 'Sí, quitarla', accion === 'terminar' ? '⏹️' : '🗑️', ButtonStyle.Danger),
            boton(`rbj_adm:ver:${r.id}`, 'Volver', '↩️', ButtonStyle.Secondary),
        )],
    });
}

async function ejecutar(client, accion, id, userId) {
    const n = Object.keys(rebajas.obtener(id)?.reservas ?? {}).length;
    const conTickets = n ? ` Queda${n === 1 ? '' : 'n'} **${n}** ticket${s(n)} abierto${s(n)} con ese precio.` : '';
    if (accion === 'pausar') {
        return await panel.pausar(client, id, userId)
            ? '⏸️ **Rebaja pausada.** Nadie puede comprarla hasta que la reanudes.' : `❌ No se pudo pausar: ${NO_PUEDE.pausar}.`;
    }
    if (accion === 'reanudar') {
        return await panel.reanudar(client, id, userId)
            ? '▶️ **Rebaja reanudada.** Ya se puede comprar otra vez.' : `❌ No se pudo reanudar: ${NO_PUEDE.reanudar}.`;
    }
    if (accion === 'terminar') {
        return await panel.terminar(client, id, 'owner', userId)
            ? `⏹️ **Rebaja terminada.**${conTickets}` : `❌ No se pudo terminar: ${NO_PUEDE.terminar}.`;
    }
    if (accion === 'quitar') {
        const r = await panel.quitar(client, id, userId);
        if (!r.ok) return `❌ No se pudo quitar: ${NO_PUEDE.quitar}.`;
        return r.borrada
            ? `🗑️ **Rebaja quitada** y su publicación borrada.${conTickets}`
            : `🗑️ **Rebaja quitada.** No pude borrar la publicación (¿me falta permiso en ese canal?): quedó marcada como terminada.${conTickets}`;
    }
    return null;
}

async function elegida(interaction, accion) {
    const r = rebajas.obtener(interaction.options.getString('rebaja'));
    if (PUEDE[accion](r)) return r;
    await safeReply(interaction, {
        content: r ? `❌ **#${r.id} · ${r.nombre}** ${NO_PUEDE[accion]}. Mírala en \`/rebaja lista\`.`
            : '❌ Esa rebaja no existe. Elígela de la lista que aparece al escribir.',
        ephemeral: true,
    });
    return null;
}

async function onGestionar(interaction) {
    const r = await elegida(interaction, 'gestionar');
    if (r) await safeReply(interaction, { ...buildGestion(r), ephemeral: true });
}

async function onPausarReanudar(interaction, accion) {
    const r = await elegida(interaction, accion);
    if (!r) return;
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;
    const aviso = await ejecutar(interaction.client, accion, r.id, interaction.user.id);
    await safeEditReply(interaction, buildGestion(rebajas.obtener(r.id), aviso));
}

async function onPedirConfirmacion(interaction, accion) {
    const r = await elegida(interaction, accion);
    if (r) await safeReply(interaction, { ...buildConfirmar(r, accion), ephemeral: true });
}

async function onBotonGestion(interaction, confirmado, accion, id) {
    if (!esAdminDeInteraccion(interaction)) {
        return safeReply(interaction, { content: '❌ No tienes permiso para gestionar rebajas.', ephemeral: true });
    }
    if (!await safeDeferUpdate(interaction)) return;
    const r = rebajas.obtener(id);
    if (!r) return safeEditReply(interaction, v2.tarjetaPayload({ color: 0x2B2D31, texto: '❌ Esa rebaja ya no existe.' }));
    if (accion === 'ver') return safeEditReply(interaction, buildGestion(r));
    if (!PUEDE[accion]?.(r)) return safeEditReply(interaction, buildGestion(r, `❌ No se puede: ${NO_PUEDE[accion] ?? 'acción desconocida'}.`));
    if (!confirmado && (accion === 'terminar' || accion === 'quitar')) return safeEditReply(interaction, buildConfirmar(r, accion));
    const aviso = await ejecutar(interaction.client, accion, id, interaction.user.id);
    return safeEditReply(interaction, buildGestion(rebajas.obtener(id), aviso));
}

async function handleRebajaAutocomplete(interaction) {
    if (!esAdminDeInteraccion(interaction)) return interaction.respond([]).catch(() => {});
    const puede = PUEDE[interaction.options.getSubcommand(false)] ?? PUEDE.gestionar;
    const q = interaction.options.getFocused().trim().toLowerCase();
    const icono = r => (r.quitada ? '🗑️' : !rebajas.activa(r) ? '⏹️' : r.pausada ? '⏸️' : '🟢');
    const opciones = rebajas.todas()
        .filter(r => puede(r) && `${r.id} ${r.nombre} ${panel.labelDe(r)}`.toLowerCase().includes(q))
        .slice(0, 25)
        .map(r => ({ name: `${icono(r)} #${r.id} · ${r.nombre} · $${fmt(r.precio1k)}/1k`.slice(0, 100), value: r.id }));
    return interaction.respond(opciones).catch(() => {});
}

// ── La compra ─────────────────────────────────────────────────────────────────

async function impedimento(interaction, r) {
    const p = rebajas.puedeComprar(r);
    if (!p.ok) return rebajas.mensajeNoPuede(r, p.motivo);
    if (!enviaDesde(r.grupo)) {
        return `${E.alert} Ahora mismo **${panel.labelDe(r)}** no está enviando Robux, así que esta rebaja no se puede comprar. Vuelve a intentarlo más tarde.`;
    }
    if (await tickets.hasActiveTicket(interaction.guild, interaction.user.id)) {
        return '❌ Ya tienes un ticket abierto. Cierra el anterior antes de crear otro.';
    }
    return null;
}

function buildModal(r) {
    return new ModalBuilder()
        .setCustomId(`rbj_modal:${r.id}`)
        .setTitle(`Rebaja · ${panel.labelDe(r)}`.slice(0, 45))
        .addComponents(
            new ActionRowBuilder().addComponents(
                new TextInputBuilder().setCustomId('usuario_roblox').setLabel('Usuario de Roblox')
                    .setPlaceholder('Tu usuario, no tu nombre visible').setStyle(TextInputStyle.Short).setMaxLength(20).setRequired(true),
            ),
            new ActionRowBuilder().addComponents(
                new TextInputBuilder().setCustomId('cantidad_robux').setLabel('Cantidad de Robux')
                    .setPlaceholder(`De ${fmt(r.min)} a ${fmt(rebajas.maxAhora(r))}, de ${rebajas.PASO} en ${rebajas.PASO}`)
                    .setStyle(TextInputStyle.Short).setMaxLength(10).setRequired(true),
            ),
        );
}

async function onComprar(interaction, id) {
    const r = rebajas.obtener(id);
    const no = await impedimento(interaction, r);
    if (no) return safeReply(interaction, { content: no, ephemeral: true });
    const ok = await safeShowModal(interaction, buildModal(r));
    if (!ok) await safeReply(interaction, { content: '❌ No se pudo abrir el formulario. Intenta de nuevo.', ephemeral: true });
}

// ¿Puede recibir desde esa comunidad? { ok, texto } — texto va a la
// confirmación y al ticket. Si Roblox no contesta se deja seguir avisando: un
// fallo de Roblox no es motivo para no venderle a quien sí cumple.
async function revisarRequisito(r, usuario) {
    const label = panel.labelDe(r);
    const g = rebajas.grupo(r.grupo);
    const minDias = groupMembership.diasMinimos(r.grupo);
    const unirse = g?.link ? `[Únete aquí](${g.link})` : 'Únete';
    try {
        const m = await groupMembership.checkMembership(r.grupo, usuario.name);
        if (!m.isMember) {
            return { ok: false, texto: `${E.alert} **${usuario.name}** no está en **${label}**, y esta rebaja solo se envía desde ahí. ${unirse} y vuelve cuando lleves **${minDias} días**.` };
        }
        if (m.days < minDias) {
            const faltan = minDias - m.days;
            return { ok: false, texto: `${E.alert} **${usuario.name}** lleva **${m.days} día${s(m.days)}** en **${label}** y Roblox pide **${minDias}** para poder recibir. Vuelve en **${faltan} día${s(faltan)}**.` };
        }
        return {
            ok: true,
            texto: `\n### Envío desde ${label}\n${SI} Llevas **${m.days} días** en la comunidad: puedes recibir desde ahí.\n-# Esta rebaja solo se envía desde **${label}**.`,
        };
    } catch (err) {
        console.warn(`[rebaja] No se pudo comprobar ${r.grupo} para "${usuario.name}":`, err?.code ?? err?.message);
        return {
            ok: true,
            texto: `\n### Envío desde ${label}\n${E.alert} Ahora mismo no se pudo comprobar tus días en la comunidad: se revisará en el ticket antes de enviar. Necesitas **${minDias} días** en ella.\n-# Esta rebaja solo se envía desde **${label}**.`,
        };
    }
}

async function handleRebajaModal(interaction) {
    if (interaction.replied || interaction.deferred) return;
    if (!await safeDeferReply(interaction, { ephemeral: true })) return;

    const userId = interaction.user.id;
    if (isLocked(`modal:${userId}`)) return safeEditReply(interaction, { content: '⏳ Espera un momento antes de intentar de nuevo.' });
    lock(`modal:${userId}`, config.TIMEOUTS.LOCK_MS);

    const r = rebajas.obtener(interaction.customId.split(':')[1]);
    const no = await impedimento(interaction, r);
    if (no) return safeEditReply(interaction, { content: no });

    const robux = rebajas.parseCantidad(interaction.fields.getTextInputValue('cantidad_robux'));
    const errCant = rebajas.errorCantidad(r, robux);
    if (errCant) return safeEditReply(interaction, { content: `${E.alert} ${errCant}` });

    const escrito = (interaction.fields.getTextInputValue('usuario_roblox') ?? '').trim();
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

    const [requisito, foto] = await Promise.all([revisarRequisito(r, usuario), roblox.getHeadshot(usuario.id).catch(() => null)]);
    if (!requisito.ok) return safeEditReply(interaction, { content: requisito.texto });

    // Precio normal solo si de verdad ahorra: si no, sin tachado ni "ahorras".
    const normal = rebajas.ahorra(r.precio1k, robux) ? rebajas.normalDe(robux) : null;
    const pedido = {
        tipo: 'comunidad',
        robloxUserId: String(usuario.id),
        robloxName: usuario.name,
        displayName: usuario.displayName || usuario.name,
        foto,
        robux,
        recibe: robux,
        precio: rebajas.precioDe(r.precio1k, robux),
        redondeado: false,
        cuponCodigo: null,
        comunidadesTexto: requisito.texto,
        comunidades: [],
        promo: { kind: 'rebaja', id: r.id, nombre: r.nombre, normal, etiqueta: 'Rebaja', grupo: r.grupo, grupoLabel: panel.labelDe(r) },
    };

    const token = pendientes.guardar(userId, pedido);
    await compra.mostrarConfirmacion(interaction, token, pedido);
}

async function handleRebajaButton(interaction) {
    const [accion, arg, id] = interaction.customId.split(':');
    if (accion === 'rbj_adm' || accion === 'rbj_ok') return onBotonGestion(interaction, accion === 'rbj_ok', arg, id);
    if (accion === 'rbj_buy') return onComprar(interaction, arg);
    if (accion === 'rbj_pub') return onPublicar(interaction, arg);
    if (accion === 'rbj_no') return onDescartar(interaction, arg);
}

module.exports = {
    handleRebaja, handleRebajaAutocomplete, handleRebajaButton, handleRebajaModal,
    __test: { borradores, vistaPrevia, buildLista, buildGestion, buildConfirmar, buildModal, PUEDE },
};
