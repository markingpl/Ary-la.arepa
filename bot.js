// bot.js - Bot de WhatsApp con respuestas fijas para Ary la arepa
// No usa inteligencia artificial: entiende palabras clave y lleva una
// conversación paso a paso para tomar pedidos a domicilio.
//
// Uso desde server.js:
//   const crearBot = require('./bot');
//   const bot = crearBot({ getDB, registrarPedido, horarios });
//   const respuesta = bot.responder(celular, mensaje, { modoPrueba });

const MINUTOS_SESION = 30;

const NUMEROS = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
  seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10
};

// Palabras que pueden ir entre la cantidad y el producto ("2 arepas campesinas")
const RELLENO = new Set(['arepa', 'arepas', 'de', 'la', 'las', 'el', 'los', 'bebida', 'bebidas', 'gaseosa', 'gaseosas']);

function normalizar(txt) {
  return String(txt || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const precio = v => `$${(Number(v) || 0).toLocaleString('es-CO')}`;

function crearBot({ getDB, registrarPedido, horarios }) {
  const sesiones = new Map(); // celular -> { paso, carrito, datos, actualizado }

  function obtenerSesion(celular) {
    let s = sesiones.get(celular);
    if (!s || Date.now() - s.actualizado > MINUTOS_SESION * 60 * 1000) {
      s = { paso: null, carrito: [], datos: {}, actualizado: Date.now() };
      sesiones.set(celular, s);
    }
    s.actualizado = Date.now();
    return s;
  }

  function reiniciar(s) {
    s.paso = null;
    s.carrito = [];
    s.datos = {};
  }

  // ---------- Catálogo ----------
  function catalogo() {
    const DB = getDB();
    const items = [];
    (DB.productos || []).forEach(p => {
      const n = normalizar(p.nombre);
      items.push({ tipo: 'arepa', id: p.id, nombre: p.nombre, precio: p.precio, claves: [n] });
    });
    (DB.bebidas || []).forEach(b => {
      const n = normalizar(b.nombre);
      const primera = n.split(' ')[0];
      const claves = [n];
      if (primera && primera.length > 2) claves.push(primera);
      if (n.includes('coca')) claves.push('coca cola', 'cocacola');
      items.push({ tipo: 'bebida', id: b.id, nombre: b.nombre, precio: b.precio, claves });
    });
    // Las claves más largas primero para que "coca cola" gane sobre "coca"
    items.forEach(i => i.claves.sort((a, b) => b.length - a.length));
    return items;
  }

  // Busca productos y cantidades dentro del mensaje
  function detectarProductos(texto) {
    const tokens = normalizar(texto).split(' ');
    const encontrados = [];
    const usados = new Set();

    catalogo().forEach(item => {
      for (const clave of item.claves) {
        const partes = clave.split(' ');
        for (let i = 0; i <= tokens.length - partes.length; i++) {
          if ([...Array(partes.length).keys()].some(k => usados.has(i + k))) continue;
          const coincide = partes.every((p, k) => {
            const t = tokens[i + k];
            return t === p || t === p + 's' || t === p + 'es';
          });
          if (!coincide) continue;

          // Buscar la cantidad hacia atrás, saltando palabras de relleno
          let cantidad = 1;
          for (let j = i - 1, saltos = 0; j >= 0 && saltos < 3; j--, saltos++) {
            const t = tokens[j];
            if (/^\d+$/.test(t)) { cantidad = parseInt(t); break; }
            if (NUMEROS[t]) { cantidad = NUMEROS[t]; break; }
            if (!RELLENO.has(t)) break;
          }
          cantidad = Math.min(Math.max(cantidad, 1), 20);

          partes.forEach((_, k) => usados.add(i + k));
          const previo = encontrados.find(e => e.item.id === item.id);
          if (previo) previo.cantidad += cantidad;
          else encontrados.push({ item, cantidad });
        }
      }
    });
    return encontrados;
  }

  // ---------- Textos ----------
  function textoMenu() {
    const DB = getDB();
    let t = `📋 *MENÚ ARY LA AREPA*\n_${(DB.info && DB.info.base) || 'Arepa agridulce rellena de queso'}_\n\n🌽 *AREPAS*\n`;
    (DB.productos || []).forEach(p => {
      t += `• *${p.nombre}* - ${precio(p.precio)}\n` + (p.desc ? `   _${p.desc}_\n` : '');
    });
    t += `\n🥤 *BEBIDAS*\n`;
    (DB.bebidas || []).forEach(b => { t += `• ${b.nombre} - ${precio(b.precio)}\n`; });
    t += `\n🛵 Domicilio *sin costo adicional*.\n\n👉 Para pedir escribe por ejemplo: _"2 Campesinas y una Coca-Cola"_`;
    return t;
  }

  function textoHorario() {
    const DB = getDB();
    const st = horarios();
    const info = DB.info || {};
    return `🕓 *HORARIOS*\n` +
      `🛵 Domicilios: ${info.horarioDomicilio || '4:00 PM a 9:30 PM'} ${st.abiertoDomicilio ? '✅ (abierto ahora)' : '⛔ (cerrado ahora)'}\n` +
      `🍽️ Mesa y recoger: ${info.horarioMesa || '4:00 PM a 9:45 PM'} ${st.abiertoMesa ? '✅ (abierto ahora)' : '⛔ (cerrado ahora)'}`;
  }

  function textoDireccion() {
    const info = getDB().info || {};
    return `📍 *Estamos en:* ${info.direccion || 'Popayán'}\n` +
      `📞 Teléfono: ${info.telefono || ''}\n\n` + textoHorario();
  }

  function textoAyuda() {
    return `🤖 Puedo ayudarte con esto:\n\n` +
      `📋 Escribe *menú* para ver arepas y precios\n` +
      `🛒 Escribe lo que quieres pedir (ej: _"una Ranchera y un Agua"_)\n` +
      `🛵 Escribe *estado* para saber cómo va tu pedido\n` +
      `📍 Escribe *dirección* u *horario*\n` +
      `🙋 Escribe *asesor* para hablar con una persona`;
  }

  function textoCarrito(s) {
    const total = s.carrito.reduce((a, c) => a + c.precio * c.cantidad, 0);
    const lineas = s.carrito.map(c => `• ${c.cantidad}x ${c.nombre} - ${precio(c.precio * c.cantidad)}`).join('\n');
    return `🛒 *Tu pedido:*\n${lineas}\n\n💰 *Total: ${precio(total)}* (domicilio sin costo)`;
  }

  function textoEstado(celular) {
    const DB = getDB();
    const pedido = (DB.pedidos || []).find(p => p && p.cliente && normalizarCel(p.cliente.celular) === normalizarCel(celular));
    if (!pedido) return `🔎 No encontré pedidos con este número.\n\n¿Quieres hacer uno? Escribe *menú* para ver las arepas.`;
    const estados = {
      PENDIENTE: '📥 Recibido. La cocina lo va a empezar en un momento.',
      PREPARANDO: '🔥 En preparación. ¡Tu arepa se está bañando en queso!',
      LISTO: '✅ Listo. Va saliendo con el domiciliario (o puedes recogerlo).',
      ENTREGADO: '🎉 Entregado. ¡Gracias por tu compra!',
      CANCELADO: `❌ Cancelado. Motivo: ${pedido.motivoCancelacion || 'sin motivo registrado'}.`
    };
    return `🛵 *Pedido ${pedido.numero}* (${pedido.fecha || ''} ${pedido.hora || ''})\n` +
      `${estados[pedido.estado] || pedido.estado}\n` +
      `Total: ${precio(pedido.total)}`;
  }

  function normalizarCel(c) {
    let d = String(c || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('57')) d = d.slice(2);
    return d;
  }

  function textoResumenFinal(s) {
    const d = s.datos;
    return `${textoCarrito(s)}\n\n` +
      `👤 ${d.nombre}\n📍 ${d.direccion}\n💳 ${d.metodoPago}` +
      (d.nota ? `\n📝 Nota: ${d.nota}` : '') +
      `\n\n¿Confirmamos el pedido? Responde *SI* para enviarlo a cocina o *cancelar*.`;
  }

  // ---------- Intenciones ----------
  const es = (t, re) => re.test(t);
  const RE = {
    cancelar: /\b(cancelar|cancela|cancelo|borrar|olvidalo|reiniciar)\b/,
    menu: /\b(menu|carta|precios?|que tienen|que venden|que hay)\b/,
    estado: /\b(estado|como va|donde va|ya viene|demora|cuanto falta|seguimiento)\b|\bmi pedido\b(?!.*\b(hacer|quiero|pedir)\b)/,
    direccion: /\b(direccion|donde (estan|quedan)|ubicacion|ubicados|local)\b/,
    horario: /\b(horario|hora|abren|cierran|abierto|atienden)\b/,
    asesor: /\b(asesor|humano|persona|ayuda real|hablar con alguien|queja|reclamo)\b/,
    saludo: /^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|ola|holi|saludos)\b/,
    gracias: /\b(gracias|muchas gracias|listo gracias)\b/,
    pedir: /\b(pedir|pedido|ordenar|domicilio|quiero|me regala|me das|me trae)\b/,
    listo: /^(listo|eso es todo|es todo|nada mas|no|no gracias|continuar|seguir|ya|ya esta|confirmar|terminar)$/,
    si: /^(si|sii|sip|claro|dale|ok|okay|confirmo|confirmado|de una|correcto|esta bien|perfecto)\b/,
    no: /^(no|nop|nel|negativo)\b/
  };

  // ---------- Flujo principal ----------
  function responder(celular, mensaje, opciones = {}) {
    const texto = normalizar(mensaje);
    if (!texto) return textoAyuda();
    const s = obtenerSesion(normalizarCel(celular) || 'anonimo');

    // Comandos que funcionan en cualquier momento
    if (es(texto, RE.cancelar)) {
      const habia = s.carrito.length > 0;
      reiniciar(s);
      return habia ? '🗑️ Listo, cancelé tu pedido. Cuando quieras empezamos de nuevo. Escribe *menú* para ver las arepas.' : textoAyuda();
    }
    if (es(texto, RE.asesor)) {
      const info = getDB().info || {};
      return `🙋 Te comunico con una persona del equipo. También puedes llamar al 📞 *${info.telefono || ''}*.\nEn breve te responden por aquí.`;
    }

    // Pasos de la toma de datos
    switch (s.paso) {
      case 'nombre':
        if (texto.length < 2) return '¿Me repites tu *nombre*, por favor?';
        s.datos.nombre = String(mensaje).trim().slice(0, 60);
        s.paso = 'direccion';
        return `Gracias, *${s.datos.nombre}* 🙌\n\n📍 ¿Cuál es la *dirección y barrio* de entrega?\n_Ej: Cra 9 #12N-45, Ciudad Jardín_`;

      case 'direccion':
        if (texto.length < 5) return '📍 Necesito la *dirección completa con barrio* para que el domiciliario llegue.';
        s.datos.direccion = String(mensaje).trim().slice(0, 150);
        s.paso = 'pago';
        return pedirPago();

      case 'confirmarDatos':
        if (es(texto, RE.si)) { s.paso = 'pago'; return pedirPago(); }
        if (es(texto, RE.no)) { s.paso = 'direccion'; return '📍 Ok, escríbeme la *nueva dirección y barrio* de entrega.'; }
        // Si escribe algo largo, se toma como dirección nueva
        if (texto.length >= 8) { s.datos.direccion = String(mensaje).trim().slice(0, 150); s.paso = 'pago'; return pedirPago(); }
        return 'Responde *SI* para usar esa dirección, o escríbeme la nueva dirección.';

      case 'pago':
        if (/\b(1|efectivo|cash|billete)\b/.test(texto)) s.datos.metodoPago = 'Efectivo';
        else if (/\b(2|nequi|bre b|breb|qr|transferencia|transfer|daviplata)\b/.test(texto)) s.datos.metodoPago = 'Nequi / Bre-B';
        else return pedirPago();
        s.paso = 'nota';
        return '📝 ¿Alguna *nota* para la cocina o el domiciliario? (ej: _salsas aparte, timbre dañado_)\nSi no, responde *no*.';

      case 'nota':
        s.datos.nota = es(texto, RE.no) || texto === 'ninguna' || texto === 'nada' ? '' : String(mensaje).trim().slice(0, 200);
        s.paso = 'confirmar';
        return textoResumenFinal(s);

      case 'confirmar':
        if (es(texto, RE.si)) return crearPedido(s, celular, opciones);
        if (es(texto, RE.no)) {
          s.paso = 'carrito';
          return `Ok, no lo envío todavía.\n\n${textoCarrito(s)}\n\nPuedes agregar más productos, escribir *listo* para continuar o *cancelar* para borrar todo.`;
        }
        return 'Responde *SI* para enviar el pedido a cocina, o *cancelar* para borrarlo.';
    }

    // Productos mencionados (en cualquier momento fuera de la toma de datos)
    const productos = detectarProductos(mensaje);
    if (productos.length > 0) {
      const st = horarios();
      if (!st.abiertoDomicilio && !opciones.modoPrueba) {
        return `⛔ En este momento no estamos tomando domicilios.\n\n${textoHorario()}\n\n¡Te esperamos en el horario de atención! 🧀`;
      }
      productos.forEach(({ item, cantidad }) => {
        const previo = s.carrito.find(c => c.id === item.id && c.tipo === item.tipo);
        if (previo) previo.cantidad += cantidad;
        else s.carrito.push({ id: item.id, tipo: item.tipo, nombre: item.nombre, precio: item.precio, cantidad });
      });
      s.paso = 'carrito';
      return `✅ ¡Anotado!\n\n${textoCarrito(s)}\n\n¿Deseas algo más? Escribe otro producto, o *listo* para continuar.`;
    }

    // Terminar de agregar productos
    if (s.paso === 'carrito' && (es(texto, RE.listo) || es(texto, RE.si))) {
      const cliente = (getDB().clientesFrecuentes || []).find(c => c && normalizarCel(c.celular) === normalizarCel(celular));
      if (cliente && cliente.nombre && cliente.direccion) {
        s.datos.nombre = cliente.nombre;
        s.datos.direccion = `${cliente.direccion}${cliente.barrio ? ', ' + cliente.barrio : ''}`;
        s.paso = 'confirmarDatos';
        return `¡Hola de nuevo, *${cliente.nombre}*! 👋\n\n¿Te lo enviamos a 📍 *${s.datos.direccion}*?\nResponde *SI* o escríbeme la nueva dirección.`;
      }
      s.paso = 'nombre';
      return '👤 ¿A nombre de quién va el pedido?';
    }

    // Preguntas generales
    if (es(texto, RE.menu)) return textoMenu();
    if (es(texto, RE.estado)) return textoEstado(celular);
    if (es(texto, RE.direccion)) return textoDireccion();
    if (es(texto, RE.horario)) return textoHorario();
    if (es(texto, RE.gracias)) return '¡Con gusto! 🧀 Que disfrutes tu arepa. Si necesitas algo más, aquí estoy.';
    if (es(texto, RE.saludo)) {
      return `👋 ¡Hola! Bienvenido a *Ary la arepa* 🧀\n\n${textoAyuda()}`;
    }
    if (es(texto, RE.pedir)) {
      return `¡Claro! 🛒 Dime qué arepas y bebidas quieres.\n_Ej: "2 Campesinas y una Coca-Cola"_\n\nSi quieres ver las opciones escribe *menú*.`;
    }

    if (s.paso === 'carrito') {
      return `No encontré ese producto en el menú 🤔\n\n${textoCarrito(s)}\n\nEscribe el nombre de otra arepa o bebida, *menú* para ver opciones, o *listo* para continuar.`;
    }
    return `No te entendí bien 🤔\n\n${textoAyuda()}`;
  }

  function pedirPago() {
    return '💳 ¿Cómo vas a pagar?\n*1.* Efectivo\n*2.* Nequi / Bre-B (QR)';
  }

  function crearPedido(s, celular, opciones) {
    const st = horarios();
    if (!st.abiertoDomicilio && !opciones.modoPrueba) {
      reiniciar(s);
      return `⛔ Lo siento, el horario de domicilios ya terminó y no pude enviar el pedido.\n\n${textoHorario()}`;
    }

    const items = [];
    s.carrito.forEach(c => {
      for (let i = 0; i < c.cantidad; i++) {
        items.push({ id: c.id, nombre: c.nombre, precio: c.precio, extras: [], notas: '', desc: c.tipo === 'bebida' ? 'Bebida' : '' });
      }
    });
    const subtotal = items.reduce((a, b) => a + b.precio, 0);
    const d = s.datos;

    const pedido = registrarPedido({
      cliente: { nombre: d.nombre, celular: normalizarCel(celular), direccion: d.direccion, barrio: 'WhatsApp' },
      modalidad: 'Domicilio',
      items,
      metodoPago: d.metodoPago,
      subtotal,
      costoEnvio: 0,
      descuento: 0,
      total: subtotal,
      notaGeneral: d.nota || '',
      origen: 'WhatsApp'
    });

    const info = getDB().info || {};
    reiniciar(s);
    let t = `🎉 *¡Pedido ${pedido.numero} recibido!*\nYa está en cocina. Total: *${precio(pedido.total)}*\n\n`;
    if (String(pedido.metodoPago).includes('Nequi')) {
      t += `📲 Paga por Nequi / Bre-B al *${info.telefono || ''}* y envíanos el comprobante por aquí.\n\n`;
    } else {
      t += `💵 Ten el efectivo listo cuando llegue el domiciliario.\n\n`;
    }
    t += `Escribe *estado* cuando quieras saber cómo va. ¡Gracias por pedir a Ary la arepa! 🧀`;
    return t;
  }

  // El cliente pide hablar con una persona (whatsapp.js pausa el bot en ese chat)
  const quiereAsesor = (mensaje) => es(normalizar(mensaje), RE.asesor);

  return { responder, quiereAsesor, _sesiones: sesiones };
}

module.exports = crearBot;
