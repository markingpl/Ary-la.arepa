// scripts/probar-cuentas.js - Revisa que las cuentas del programa cuadren.
//
// Arranca el servidor con datos temporales (no toca los datos reales), hace ventas de
// todos los tipos y compara cada total con el resultado calculado a mano.
//
// Uso: node scripts/probar-cuentas.js

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PUERTO = 3987;
const BASE = `http://127.0.0.1:${PUERTO}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ary-cuentas-'));
const env = { ...process.env, ARY_DATA_DIR: dir, PORT: String(PUERTO) };
['SUPABASE_KEY', 'SUPABASE_URL', 'RENDER', 'PREFIJO_PEDIDOS'].forEach(k => delete env[k]);

let fallas = 0, pruebas = 0;
function igual(nombre, obtenido, esperado) {
  pruebas++;
  const bien = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!bien) fallas++;
  console.log(`${bien ? '  ok  ' : 'FALLA '} ${nombre}${bien ? '' : `\n         esperado: ${JSON.stringify(esperado)}\n         obtenido: ${JSON.stringify(obtenido)}`}`);
}
const pedir = async (metodo, ruta, cuerpo) => {
  const r = await fetch(BASE + ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { http: r.status, ...(await r.json().then(d => (Array.isArray(d) ? { lista: d } : d)).catch(() => ({}))) };
};
const esperar = ms => new Promise(r => setTimeout(r, ms));
const item = (nombre, precio) => ({ id: nombre, nombre, precio, extras: [], notas: '' });
const venta = (extra) => pedir('POST', '/api/pedidos', {
  origen: 'POS', cajero: 'Prueba', modalidad: 'Mesa 1', metodoPago: 'Efectivo',
  cliente: { nombre: 'Consumidor Final', celular: '' }, costoEnvio: 0, descuento: 0, ...extra
});
const web = (extra) => pedir('POST', '/api/pedidos', {
  modoPrueba: true, modalidad: 'Domicilio', metodoPago: 'Efectivo',
  cliente: { nombre: 'Web', celular: '' }, costoEnvio: 0, descuento: 0, ...extra
});
const cierreDe = async id => (await pedir('GET', '/api/caja/historial')).lista.find(c => c.id === id);

async function correr() {
  console.log('\n— Ventas de un turno —');
  igual('sin caja abierta no se registra una venta del POS', (await venta({ items: [item('Agua', 2000)] })).ok, false);
  await web({ items: [item('Agua', 2000)], subtotal: 2000, total: 2000 }); // llega antes de abrir la caja
  await esperar(20);
  await pedir('POST', '/api/caja/abrir', { cajeroNombre: 'Prueba', baseInicial: 50000 });

  const a = await venta({ items: [item('Campesina', 26000), item('Agua', 2000)], pagaCon: 50000 });
  igual('efectivo: total y cambio', [a.pedido.total, a.pedido.cambio], [28000, 22000]);
  await venta({ items: [item('Doriloca', 25000)], metodoPago: 'Nequi / Bre-B' });
  const div = await venta({ items: [item('Ranchera', 24000)], metodoPago: 'Dividido', pagos: [{ metodo: 'Efectivo', monto: 10000 }, { metodo: 'Nequi / Bre-B', monto: 14000 }] });
  const rappi = await venta({ items: [item('Mexicana', 22000)], modalidad: 'Rappi', metodoPago: 'Rappi' });
  igual('Rappi: comisión y neto', [rappi.pedido.comisionRappi, rappi.pedido.netoRappi], [4400, 17600]);
  await venta({ items: [item('Hawaiana', 17500)], metodoPago: 'Pauta' });
  const desc = await venta({ items: [item('Tocineta', 23000), item('Tocineta', 23000)], descuento: 4600, descuentoDetalle: 'Descuento 10%' });
  igual('descuento 10 %', desc.pedido.total, 41400);
  const texto = await venta({ items: [item('Quipitos', '16500'), item('Agua', '2000')] });
  igual('precios guardados como texto se suman como números', texto.pedido.total, 18500);

  let r = await pedir('GET', '/api/caja/resumen');
  igual('caja: efectivo (incluye el pedido web hecho antes de abrir)', r.ventasEfectivo, 28000 + 10000 + 41400 + 18500 + 2000);
  igual('caja: digital', r.ventasDigital, 25000 + 14000);
  igual('caja: total = efectivo + digital + Rappi neto', r.totalVentas, r.ventasEfectivo + r.ventasDigital + 17600);
  igual('caja: efectivo esperado = base + efectivo', r.totalEnCajaEsperado, 50000 + r.ventasEfectivo);

  console.log('\n— Ediciones —');
  const e1 = await pedir('PUT', `/api/pedidos/${desc.id}`, { items: [item('Tocineta', 23000)] });
  igual('al quitar un producto, el descuento del 10 % se vuelve a calcular', [e1.pedido.descuento, e1.pedido.total], [2300, 20700]);
  const e2 = await pedir('PUT', `/api/pedidos/${a.id}`, { items: [item('Campesina', 26000), item('Campesina', 26000)] });
  igual('si el total supera "paga con", no queda un cambio falso', [e2.pedido.total, e2.pedido.cambio], [52000, undefined]);
  const e3 = await pedir('PUT', `/api/pedidos/${div.id}`, { metodoPago: 'Efectivo' });
  igual('de dividido a efectivo', [e3.pedido.metodoPago, e3.pedido.pagos], ['Efectivo', undefined]);

  console.log('\n— Pedidos web —');
  const w1 = await web({ items: [item('Agua', 2000)], subtotal: 2000, descuento: 5000, total: 0 });
  igual('el descuento no puede superar el subtotal', [w1.pedido.descuento, w1.pedido.total], [2000, 0]);
  const w2 = await web({ items: [item('Campesina', 26000)], subtotal: 1, total: 1 });
  igual('el total sale de los productos', [w2.pedido.subtotal, w2.pedido.total], [26000, 26000]);

  console.log('\n— Envíos repetidos —');
  const x1 = await venta({ items: [item('Agua', 2000)], claveEnvio: 'prueba-1' });
  const x2 = await venta({ items: [item('Agua', 2000)], claveEnvio: 'prueba-1' });
  igual('la misma venta enviada dos veces se registra una sola vez', x1.id, x2.id);
  const varios = await Promise.all(Array.from({ length: 24 }, () => venta({ items: [item('Agua', 2000)] })));
  igual('24 ventas seguidas: 24 identificadores distintos', new Set(varios.map(v => v.id)).size, 24);

  console.log('\n— Cierre y cambios después del cierre —');
  const antes = await pedir('GET', '/api/caja/resumen');
  const pedidos = (await pedir('GET', '/api/pedidos')).lista.filter(p => p.estado !== 'CANCELADO');
  const neto = pedidos.reduce((s, p) => s + p.total - (p.comisionRappi || 0), 0);
  igual('el total de la caja es igual a la suma de los pedidos', antes.totalVentas, neto);
  const cancelado = await venta({ items: [item('Agua', 2000)] });
  await pedir('POST', `/api/pedidos/${cancelado.id}/cancelar`, { motivo: 'prueba' });
  const pendientes = (await pedir('GET', '/api/pedidos?activos=1')).lista.length;
  const c = (await pedir('POST', '/api/caja/cerrar')).resumenCierre;
  igual('al cerrar, cocina queda sin pedidos pendientes', [c.pedidosCompletados, (await pedir('GET', '/api/pedidos?activos=1')).lista.length], [pendientes, 0]);
  igual('un pedido cancelado sigue cancelado', (await pedir('GET', `/api/pedido/${cancelado.id}`)).estado, 'CANCELADO');
  igual('el cierre guarda lo mismo que mostraba la caja', c.totalVentas, antes.totalVentas);
  await pedir('POST', `/api/pedidos/${varios[0].id}/cancelar`, { motivo: 'prueba' });
  igual('cancelar un pedido de un turno cerrado corrige ese cierre', (await cierreDe(c.id)).totalVentas, c.totalVentas - 2000);
  await pedir('PUT', `/api/pedidos/${w2.id}`, { items: [item('Campesina', 26000), item('Agua', 2000)] });
  igual('editar un pedido web de un turno cerrado corrige ese cierre', (await cierreDe(c.id)).totalVentas, c.totalVentas);

  console.log('\n— Historial de cierres —');
  const ayer = Date.now() - 24 * 60 * 60 * 1000;
  const iso = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const viejo = (id, turnoId, timestamp, precio, extra) => ({ id, numero: '#' + id, turnoId, timestamp, items: [item('Campesina', precio)], subtotal: precio, total: precio, metodoPago: 'Efectivo', modalidad: 'Mesa 1', estado: 'ENTREGADO', ...extra });
  await pedir('POST', '/api/admin/importar-pedidos', {
    pedidos: [
      viejo('v1', `TURNO-${ayer - 9e8}`, ayer - 9e8, 20000),                       // turno que nunca se cerró
      viejo('v2', null, ayer - 18e8, 15000),                                       // sin turno
      viejo('v3', 'TURNO-viejo', ayer - 27e8, 10000),                              // un cierre que cubre dos días
      viejo('v4', 'TURNO-viejo', ayer - 27e8 + 864e5, 20000, { modalidad: 'Rappi', metodoPago: 'Rappi' })
    ],
    cierres: [{ id: 'TURNO-viejo', aperturaTs: ayer - 27e8, cierreTs: ayer - 27e8 + 9e7, baseInicial: 1000, ventasEfectivo: 10000, ventasDigital: 0, ventasRappi: 20000, totalVentas: 30000 }]
  });
  const historial = (await pedir('GET', '/api/caja/historial')).lista;
  igual('sale el turno que nunca se cerró', historial.filter(h => h.situacion === 'sin-cierre').map(h => h.totalVentas), [20000]);
  igual('salen las ventas sin turno', historial.filter(h => h.situacion === 'sin-turno').map(h => h.totalVentas), [15000]);
  const hv = historial.find(h => h.id === 'TURNO-viejo');
  igual('un cierre viejo sin comisión de Rappi la muestra', [hv.comisionRappi, hv.totalVentas, hv.totalPedidos], [4000, 26000, 2]);
  igual('un cierre de dos días dice cuánto se vendió cada día', hv.ventasPorDia.map(d => [d.dia, d.total]), [[iso(ayer - 27e8), 10000], [iso(ayer - 27e8 + 864e5), 16000]]);
  const todos = (await pedir('GET', '/api/pedidos')).lista.filter(p => p.estado !== 'CANCELADO');
  igual('el historial de caja suma lo mismo que todos los pedidos', historial.reduce((s, h) => s + h.totalVentas, 0),
    todos.reduce((s, p) => s + p.total - (p.id === 'v4' ? 4000 : p.comisionRappi || 0), 0));

  console.log('\n— Sincronización entre equipos —');
  const Pagos = require('../pagos');
  igual('un pedido que dejó de estar dividido no conserva las partes viejas',
    Pagos.desglose({ metodoPago: 'Efectivo', total: 30000, pagos: [{ metodo: 'Efectivo', monto: 10000 }, { metodo: 'Nequi / Bre-B', monto: 10000 }] }),
    [{ metodo: 'Efectivo', monto: 30000 }]);

  console.log('\n— Gastos —');
  const g = (await pedir('POST', '/api/admin/gastos', { descripcion: 'Gas', cantidad: 2, valorUnitario: 45000 })).gasto;
  igual('gasto: cantidad x valor', g.valorTotal, 90000);
  igual('gasto: queda con la fecha de Colombia', g.fecha, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }));
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/caja/resumen'); break; } catch (e) { await esperar(200); } }
    await correr();
  } catch (e) {
    fallas++;
    console.error('La prueba se detuvo:', e);
  } finally {
    srv.kill();
    await esperar(400);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\n${fallas ? `✕ ${fallas} de ${pruebas} cuentas no cuadran` : `✓ Las ${pruebas} cuentas cuadran`}`);
  process.exit(fallas ? 1 : 0);
})();
