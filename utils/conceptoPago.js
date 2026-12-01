'use strict';

// ── El concepto del pago ──────────────────────────────────────────────────────
// El cliente pone su usuario de Roblox como concepto al pagar: así se sabe de
// quién es cada transferencia. Un solo texto para todos los tickets de compra.
//
// La etiqueta NO puede ser "Usuario de Roblox": ésa la lee utils/orderNotify.js
// del resumen del pedido.

const ALERTA = '<:alert:1501220021035204658>';

function lineas(robloxName = null) {
    return [
        `${ALERTA} **Antes de enviar tu pago**`,
        robloxName
            ? `Pon tu usuario de Roblox como **concepto** de la transferencia o pago:\n\`\`\`${robloxName}\`\`\``
            : 'Pon tu **usuario de Roblox** como **concepto** de la transferencia o pago.',
        '-# Si tu método de pago no permite concepto, solo envía el comprobante.',
    ];
}

module.exports = { lineas, texto: robloxName => lineas(robloxName).join('\n') };
