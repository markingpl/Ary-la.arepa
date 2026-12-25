// pagos.js - Pagos divididos (varias formas de pago en un mismo pedido)
//
// Un pedido pagado de una sola forma tiene metodoPago = 'Efectivo', 'Nequi / Bre-B', etc.
// Un pedido con la cuenta dividida guarda:
//   pagos: [{ metodo, monto, pagaCon?, cambio? }, ...]
//   metodoPago: 'Dividido: Efectivo $20.000 + Nequi / Bre-B $15.000'
// El texto de metodoPago se puede leer de vuelta, así el desglose no se pierde
// aunque la tabla de la nube no tenga la columna "pagos".

const PREFIJO = 'Dividido: ';

const pesos = n => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');

function textoMetodo(pagos) {
  return PREFIJO + pagos.map(p => `${p.metodo} ${pesos(p.monto)}`).join(' + ');
}

// Lee "Dividido: Efectivo $20.000 + Nequi / Bre-B $15.000"
function leerTexto(metodoPago) {
  const t = String(metodoPago || '');
  if (!t.startsWith(PREFIJO)) return null;
  const pagos = t.slice(PREFIJO.length).split(' + ').map(parte => {
    const m = parte.match(/^(.*) \$([\d.,]+)$/);
    return m ? { metodo: m[1].trim(), monto: Number(m[2].replace(/[.,]/g, '')) || 0 } : null;
  });
  return pagos.length && pagos.every(Boolean) ? pagos : null;
}

// Desglose de un pedido: siempre una lista de { metodo, monto }
function desglose(pedido) {
  if (!pedido) return [];
  // Rappi lo paga la plataforma: no entra a la caja (los pedidos viejos quedaron como "Efectivo")
  if (String(pedido.modalidad || '').toLowerCase().includes('rappi') && !/pauta/i.test(pedido.metodoPago || '')) {
    return [{ metodo: 'Rappi', monto: Number(pedido.total) || 0 }];
  }
  // Las partes solo cuentan si el pedido sigue dividido (al pasar a una sola forma de
  // pago, otro equipo puede conservar la lista vieja y sumaría valores que ya no son)
  if (String(pedido.metodoPago || '').startsWith(PREFIJO) && Array.isArray(pedido.pagos) && pedido.pagos.length > 1) return pedido.pagos;
  const leidos = leerTexto(pedido.metodoPago);
  if (leidos) return leidos;
  return [{ metodo: pedido.metodoPago || 'Efectivo', monto: Number(pedido.total) || 0 }];
}

// Valida y normaliza los pagos que llegan del POS. Devuelve { pagos } o { error }.
function normalizar(pagos, total) {
  if (!Array.isArray(pagos) || pagos.length < 2) return { pagos: null };
  const limpios = pagos.map(p => {
    const monto = Math.round(Number(p && p.monto) || 0);
    const metodo = String((p && p.metodo) || '').trim();
    const fila = { metodo, monto };
    if (/efectivo/i.test(metodo) && Number(p.pagaCon) > 0) {
      fila.pagaCon = Math.round(Number(p.pagaCon));
      fila.cambio = Math.max(0, fila.pagaCon - monto);
    }
    return fila;
  });
  if (limpios.some(p => !p.metodo || p.monto <= 0 || /pauta/i.test(p.metodo))) {
    return { error: 'Cada parte del pago necesita una forma de pago y un valor mayor a cero.' };
  }
  const suma = limpios.reduce((a, p) => a + p.monto, 0);
  if (suma !== Math.round(Number(total) || 0)) {
    return { error: `Las partes suman ${pesos(suma)} pero el total es ${pesos(total)}.` };
  }
  return { pagos: limpios };
}

module.exports = { textoMetodo, leerTexto, desglose, normalizar, esDividido: p => desglose(p).length > 1 };
