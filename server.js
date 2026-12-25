process.on('unhandledRejection', (reason) => console.error('⚠️ Rejection capturada:', reason));
process.on('uncaughtException', (err) => console.error('⚠️ Exception capturada:', err.message));

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const crearSync = require('./sync');
const Pagos = require('./pagos');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.json({
  limit: '15mb',
  // El webhook de WhatsApp necesita el mensaje original para comprobar la firma de Meta
  verify: (req, res, buf) => { if (req.originalUrl.startsWith('/webhook/whatsapp')) req.rawBody = buf; }
}));
app.use(express.urlencoded({ limit: '15mb', extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/img', express.static(path.join(__dirname, 'public', 'img')));

// Librerías servidas desde el propio programa (funcionan sin internet)
const carpetaPaquete = (p) => {
  const directa = path.join(__dirname, 'node_modules', p);
  if (fs.existsSync(directa)) return directa;
  return path.dirname(require.resolve(p + '/package.json'));
};
const servirVendor = (ruta, paquete, sub = '') => {
  try { app.use(ruta, express.static(path.join(carpetaPaquete(paquete), sub), { maxAge: '7d' })); }
  catch (e) { console.error(`⚠️ Falta la librería ${paquete}. Ejecuta npm install.`); }
};
servirVendor('/vendor/fontawesome', '@fortawesome/fontawesome-free');
servirVendor('/vendor/chartjs', 'chart.js', 'dist');
servirVendor('/vendor/xlsx', 'xlsx', 'dist');
servirVendor('/vendor/fonts/montserrat', '@fontsource/montserrat');
servirVendor('/vendor/fonts/caveat', '@fontsource/caveat');

// Códigos QR generados en el propio programa (antes usaban un servicio de internet)
app.get('/api/qr', async (req, res) => {
  try {
    const QRCode = require('qrcode');
    const size = Math.min(Math.max(parseInt(req.query.size) || 200, 80), 800);
    const png = await QRCode.toBuffer(String(req.query.data || '').slice(0, 1000) || ' ', { width: size, margin: 1 });
    res.type('png').set('Cache-Control', 'public, max-age=86400').send(png);
  } catch (e) {
    res.status(500).send('No se pudo generar el QR');
  }
});

// En la app instalada (Electron) la carpeta del programa es de solo lectura,
// por eso main.js indica una carpeta de datos del usuario con ARY_DATA_DIR.
const DATA_DIR = process.env.ARY_DATA_DIR || __dirname;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
const DATA_FILE = path.join(DATA_DIR, 'data.json');

const DB_DEFAULT = {
  info: {
    nombre: "Ary la arepa",
    eslogan: "De Popayán para el mundo",
    base: "Base de Arepa agridulce, rellena con abundante queso y bañada en queso fundido",
    direccion: "Cra 7 #10N-22 B, Prados del Norte en WokHouse",
    telefono: "3215035691",
    nit: "1061789456-1",
    horarioDomicilio: "4:00 PM a 9:30 PM",
    horarioMesa: "4:00 PM a 9:45 PM",
    numeroMesas: 8,
    comisionRappi: 20, // % que cobra Rappi por cada pedido
    pinAdmin: "1234"
  },
  configPuntos: {
    puntosPorArepa: 1,
    puntosMinimosParaCanje: 5,
    valorDescuentoCanje: 5000,
    activo: true
  },
  gastos: [
    { id: 'gst-1', fecha: '2026-10-18', hora: '10:30', descripcion: 'Gas propano pipa 40lb', cantidad: 1, valorUnitario: 85000, valorTotal: 85000, categoria: 'Servicios' },
    { id: 'gst-2', fecha: '2026-10-18', hora: '12:00', descripcion: 'Bolsas y servilletas', cantidad: 5, valorUnitario: 6000, valorTotal: 30000, categoria: 'Empaques' }
  ],
  nomina: {
    empleados: [
      { id: 1, nombre: 'Carlos Andrés', cargo: 'Parrillero / Cocinero', telefono: '3120001122', pagoTurno: 45000 },
      { id: 2, nombre: 'Laura Gómez', cargo: 'Cajera', telefono: '3150003344', pagoTurno: 40000 },
      { id: 3, nombre: 'Julián Moto', cargo: 'Domiciliario', telefono: '3180005566', pagoTurno: 35000 }
    ],
    pagos: [
      { id: 'nom-1', fecha: '2026-10-18', hora: '22:15', empleadoId: 1, empleadoNombre: 'Carlos Andrés', monto: 45000, concepto: 'Turno dominical noche' }
    ]
  },
  usuarios: [
    { id: 1, usuario: 'admin', clave: '1234', nombre: 'Administrador', rol: 'ADMIN' },
    { id: 2, usuario: 'cajero1', clave: '2024', nombre: 'Cajero Principal', rol: 'CAJERO' }
  ],
  clientesFrecuentes: [
    { id: 1, nombre: 'Juan Camilo', celular: '3110000000', direccion: 'Cra 9 # 12N-45', barrio: 'Ciudad Jardín', pedidos: 4, puntos: 4 }
  ],
  cupones: [
    { id: 1, codigo: 'POPAYAN10', tipo: 'PORCENTAJE', valor: 10, activo: true, usos: 0 },
    { id: 2, codigo: 'ARY5K', tipo: 'FIJO', valor: 5000, activo: true, usos: 0 }
  ],
  inventario: [
    { id: 'inv-1', nombre: 'Arepa Base Agridulce', unidad: 'unidades', porcionTamano: 1, stockActual: 100, stockMinimo: 20 },
    { id: 'inv-2', nombre: 'Queso Fundido Artesanal', unidad: 'gramos', porcionTamano: 80, stockActual: 8000, stockMinimo: 1600 },
    { id: 'inv-3', nombre: 'Carne Desmechada', unidad: 'gramos', porcionTamano: 100, stockActual: 5000, stockMinimo: 1000 },
    { id: 'inv-4', nombre: 'Pollo Desmechado', unidad: 'gramos', porcionTamano: 100, stockActual: 5000, stockMinimo: 1000 },
    { id: 'inv-5', nombre: 'Chorizo Ahumado', unidad: 'unidades', porcionTamano: 1, stockActual: 50, stockMinimo: 10 },
    { id: 'inv-6', nombre: 'Tocineta Ahumada', unidad: 'gramos', porcionTamano: 60, stockActual: 3000, stockMinimo: 600 },
    { id: 'inv-7', nombre: 'Doritos / Totopos', unidad: 'unidades', porcionTamano: 1, stockActual: 40, stockMinimo: 10 },
    { id: 'inv-8', nombre: 'Bowls Térmicos Domicilio', unidad: 'unidades', porcionTamano: 1, stockActual: 120, stockMinimo: 25 },
    { id: 'inv-9', nombre: 'Coca-Cola Cero 250ml', unidad: 'unidades', porcionTamano: 1, stockActual: 36, stockMinimo: 12 }
  ],
  recetas: {
    'Campesina': { 'inv-1': 1, 'inv-2': 80, 'inv-3': 100, 'inv-5': 1 },
    'Doriloca': { 'inv-1': 1, 'inv-2': 80, 'inv-3': 100, 'inv-7': 1 },
    'Ranchera': { 'inv-1': 1, 'inv-2': 80, 'inv-4': 100 },
    'Tocineta': { 'inv-1': 1, 'inv-2': 80, 'inv-4': 80, 'inv-6': 60 },
    'Mexicana': { 'inv-1': 1, 'inv-2': 80, 'inv-3': 100, 'inv-7': 1 },
    'Hawaiana': { 'inv-1': 1, 'inv-2': 80 },
    'Quipitos': { 'inv-1': 1, 'inv-2': 60 }
  },
  barrios: [
    { nombre: 'Prados del Norte (Local)', costo: 2000 },
    { nombre: 'Bello Horizonte', costo: 4000 },
    { nombre: 'Ciudad Jardín', costo: 4000 },
    { nombre: 'Centro / Parque Caldas', costo: 4500 },
    { nombre: 'La Pamba / Pomona', costo: 5000 },
    { nombre: 'La Esmeralda', costo: 4500 },
    { nombre: 'Pandiguando', costo: 4500 },
    { nombre: 'Valencia', costo: 4500 },
    { nombre: 'Palacé / Villa del Viento', costo: 6000 },
    { nombre: 'Santa Clara / Los Hoyos', costo: 4000 }
  ],
  productos: [
    { id: 1, cat: 'arepas', nombre: 'Campesina', desc: 'Chorizo ahumado • carne desmechada • guacamole • salsas de la casa', precio: 26000, costoNeto: 10500, img: '/img/campesina.png' },
    { id: 2, cat: 'arepas', nombre: 'Doriloca', desc: 'Doritos • pico de gallo • carne desmechada • guacamole • salsas de la casa', precio: 25000, costoNeto: 9800, img: '/img/doriloca.png' },
    { id: 3, cat: 'arepas', nombre: 'Ranchera', desc: 'Pollo desmechado • salchicha ranchera • huevo de codorniz • salsas de la casa', precio: 24000, costoNeto: 9200, img: '/img/ranchera.png' },
    { id: 4, cat: 'arepas', nombre: 'Tocineta', desc: 'Tocineta ahumada • pollo desmechado • salsas de la casa', precio: 23000, costoNeto: 8900, img: '/img/tocineta.png' },
    { id: 5, cat: 'arepas', nombre: 'Mexicana', desc: 'Carne desmechada • jalapeños • totopos • guacamole • salsas de la casa', precio: 22000, costoNeto: 8600, img: '/img/mexicana.png' },
    { id: 6, cat: 'arepas', nombre: 'Hawaiana', desc: 'Tiras de jamón ahumado • piña calada • lonchas de jamón • salsas de la casa', precio: 17500, costoNeto: 6800, img: '/img/hawaiana.png' },
    { id: 7, cat: 'arepas', nombre: 'Quipitos', desc: 'Quipitos • leche condensada • arequipe', precio: 16500, costoNeto: 5900, img: '/img/quipitos.png' }
  ],
  extras: [
    { id: 'ex-1', nombre: 'Ranchera', precio: 5000 },
    { id: 'ex-2', nombre: 'Carne desmechada', precio: 4500 },
    { id: 'ex-3', nombre: 'Chorizo', precio: 4000 },
    { id: 'ex-4', nombre: 'Pollo desmechado', precio: 3000 },
    { id: 'ex-5', nombre: 'Tocineta', precio: 2000 },
    { id: 'ex-6', nombre: 'Jamón', precio: 2000 },
    { id: 'ex-7', nombre: 'Piña Calada', precio: 2000 },
    { id: 'ex-8', nombre: 'Pico de Gallo', precio: 2000 },
    { id: 'ex-9', nombre: 'Doritos', precio: 2000 },
    { id: 'ex-10', nombre: 'Guacamole', precio: 2000 },
    { id: 'ex-11', nombre: 'Huevo x2', precio: 1000 },
    { id: 'ex-12', nombre: 'Quipito', precio: 1000 },
    { id: 'ex-13', nombre: 'Queso extra', precio: 5000 },
    { id: 'ex-14', nombre: 'Arepa sola', precio: 7000 }
  ],
  bebidas: [
    { id: 101, nombre: 'Coca-Cola Cero 250ml', precio: 3000, costoNeto: 1800 },
    { id: 102, nombre: 'Manzana Cero 250ml', precio: 3000, costoNeto: 1800 },
    { id: 103, nombre: 'Colombiana Cero 250ml', precio: 3000, costoNeto: 1800 },
    { id: 104, nombre: 'Pepsi Cero 250ml', precio: 3000, costoNeto: 1700 },
    { id: 105, nombre: 'Pony Mini', precio: 3000, costoNeto: 1800 },
    { id: 106, nombre: 'Agua', precio: 2000, costoNeto: 900 }
  ],
  pedidos: [],
  contadorPedido: 0,
  turnoActual: null,
  historialTurnos: []
};

// Copias automáticas: una por día en la carpeta "copias" (se guardan las últimas 30)
const COPIAS_DIR = path.join(DATA_DIR, 'copias');
const MAX_COPIAS = 30;

// Lee data.json. Si está dañado (ej. se apagó el equipo mientras guardaba) NO se
// empieza con el historial vacío: se aparta el archivo dañado y se usa la copia más reciente.
function leerDatosGuardados() {
  const leer = (archivo) => {
    const d = JSON.parse(fs.readFileSync(archivo, 'utf-8'));
    if (!d || typeof d !== 'object') throw new Error('contenido inválido');
    return d;
  };
  if (fs.existsSync(DATA_FILE)) {
    try { return leer(DATA_FILE); }
    catch (e) {
      const apartado = path.join(DATA_DIR, `data.danado-${Date.now()}.json`);
      try { fs.renameSync(DATA_FILE, apartado); } catch (e2) {}
      console.error(`⚠️ data.json estaba dañado (${e.message}). Se apartó como ${path.basename(apartado)}.`);
    }
  }
  const candidatos = [`${DATA_FILE}.tmp`];
  try {
    fs.readdirSync(COPIAS_DIR).filter(f => /^data-.*\.json$/.test(f)).sort().reverse()
      .forEach(f => candidatos.push(path.join(COPIAS_DIR, f)));
  } catch (e) {}
  for (const archivo of candidatos) {
    if (!fs.existsSync(archivo)) continue;
    try {
      const d = leer(archivo);
      console.log(`✓ Datos recuperados desde ${path.relative(DATA_DIR, archivo)}`);
      return d;
    } catch (e) {}
  }
  return null;
}

// Carga con fusión segura
let DB = DB_DEFAULT;
{
  try {
    const dataGuardada = leerDatosGuardados();
    if (dataGuardada && typeof dataGuardada === 'object') {
      DB = {
        ...DB_DEFAULT,
        ...dataGuardada,
        info: { ...DB_DEFAULT.info, ...(dataGuardada.info || {}) },
        configPuntos: { ...DB_DEFAULT.configPuntos, ...(dataGuardada.configPuntos || {}) },
        gastos: Array.isArray(dataGuardada.gastos) ? dataGuardada.gastos : DB_DEFAULT.gastos,
        nomina: (dataGuardada.nomina && Array.isArray(dataGuardada.nomina.empleados)) ? dataGuardada.nomina : DB_DEFAULT.nomina,
        recetas: { ...DB_DEFAULT.recetas, ...(dataGuardada.recetas || {}) },
        cupones: Array.isArray(dataGuardada.cupones) ? dataGuardada.cupones : DB_DEFAULT.cupones,
        inventario: Array.isArray(dataGuardada.inventario) ? dataGuardada.inventario : DB_DEFAULT.inventario,
        clientesFrecuentes: Array.isArray(dataGuardada.clientesFrecuentes) ? dataGuardada.clientesFrecuentes : DB_DEFAULT.clientesFrecuentes,
        pedidos: Array.isArray(dataGuardada.pedidos) ? dataGuardada.pedidos : []
      };
    }
  } catch (e) {
    DB = DB_DEFAULT;
  }
}

if (!Array.isArray(DB.clientesFrecuentes)) DB.clientesFrecuentes = [];
if (!Array.isArray(DB.pedidos)) DB.pedidos = [];
if (!Array.isArray(DB.gastos)) DB.gastos = [];
if (!DB.nomina) DB.nomina = DB_DEFAULT.nomina;
// Antes el bowl de domicilio (inv-8) se descontaba fijo; ahora se marca como "empaque" y se puede cambiar
(DB.inventario || []).forEach(i => { if (i && i.id === 'inv-8' && i.empaqueDomicilio === undefined) i.empaqueDomicilio = true; });

// La copia del día se actualiza como máximo cada 15 minutos (en un equipo lento,
// copiar todo el archivo en cada venta se nota)
let ultimaCopiaMs = 0;
function copiaDiaria() {
  if (Date.now() - ultimaCopiaMs < 15 * 60 * 1000) return;
  ultimaCopiaMs = Date.now();
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }); // AAAA-MM-DD
  const destino = path.join(COPIAS_DIR, `data-${hoy}.json`);
  try {
    fs.mkdirSync(COPIAS_DIR, { recursive: true });
    fs.copyFileSync(DATA_FILE, destino); // la copia del día se actualiza con cada guardado
    const viejas = fs.readdirSync(COPIAS_DIR).filter(f => /^data-.*\.json$/.test(f)).sort().reverse().slice(MAX_COPIAS);
    viejas.forEach(f => { try { fs.unlinkSync(path.join(COPIAS_DIR, f)); } catch (e) {} });
  } catch (e) {
    console.error('⚠️ No se pudo hacer la copia diaria:', e.message);
  }
}

function escribirArchivoLocal() {
  clearTimeout(temporizadorGuardado);
  temporizadorGuardado = null;
  try {
    // Se escribe primero en un archivo temporal y luego se reemplaza: si el equipo
    // se apaga a mitad del guardado, data.json no queda dañado.
    // Sin sangría: el archivo pesa casi la mitad y se escribe más rápido.
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(DB));
    fs.renameSync(tmp, DATA_FILE);
    copiaDiaria();
  } catch (err) {
    console.error('⚠️ No se pudo guardar data.json:', err.message);
  }
}

// Una venta toca varias cosas (inventario, clientes, pedido): se agrupan en un solo
// guardado un instante después, en vez de escribir el archivo completo tres veces.
let temporizadorGuardado = null;
function guardarArchivoLocal() {
  if (!temporizadorGuardado) temporizadorGuardado = setTimeout(escribirArchivoLocal, 250);
}

// Guardar lo pendiente antes de que el programa se cierre
process.on('exit', () => { if (temporizadorGuardado) escribirArchivoLocal(); });
['SIGINT', 'SIGTERM'].forEach(sig => process.on(sig, () => { if (temporizadorGuardado) escribirArchivoLocal(); process.exit(0); }));

// Guarda en el computador y anota el cambio para subirlo a la nube
function guardarDB(claveModificada = null) {
  guardarArchivoLocal();
  if (claveModificada) sync.marcarConfig(claveModificada);
}

// Guarda un pedido nuevo o modificado y lo anota para la nube
function guardarPedido(pedido) {
  guardarArchivoLocal();
  if (pedido && pedido.id) {
    sync.marcarPedido(pedido.id);
    // Respaldo de emergencia: cada pedido queda escrito en los registros (logs) del
    // servidor, en una línea que se puede copiar e importar si todo lo demás falla.
    try { console.log('RESPALDO_PEDIDO ' + JSON.stringify(pedido)); } catch (e) {}
  }
}

const sync = crearSync({
  dataDir: DATA_DIR,
  urlPorDefecto: 'https://rwoioajzmkjtaveosgyh.supabase.co',
  getDB: () => DB,
  guardarLocal: guardarArchivoLocal,
  // Pedidos que llegan desde otro equipo (ej. menú web en la nube)
  onPedidoNuevo: (p) => {
    aplicarComisionRappi(p);
    io.emit('pedido-creado', p);
    // Llegó tarde (ej. no había internet) y su turno ya se cerró: se corrige ese cierre.
    // Al arrancar se descarga todo el historial: ahí no se toca ningún cierre.
    if (sync.obtenerEstado().historialListo && !p.turnoId) recalcularCierreDe(p);
  },
  onPedidoActualizado: (p) => {
    aplicarComisionRappi(p); // el total pudo cambiar en el otro equipo
    io.emit('estado-actualizado', { id: p.id, nuevoEstado: p.estado, pedido: p });
  },
  // Menú, cajeros, etc. cambiados desde otro equipo: las pantallas abiertas se actualizan
  onConfigActualizada: (claves) => {
    preciosNumericos();
    recuperarTurnoNube();
    io.emit('config-actualizada', { claves });
  }
});

// Los precios siempre como números: un precio guardado como texto se "pega" en vez
// de sumarse (26000 + "2000" = "260002000")
function preciosNumericos() {
  ['productos', 'extras', 'bebidas'].forEach(k => (Array.isArray(DB[k]) ? DB[k] : []).forEach(it => {
    if (it && typeof it.precio !== 'number') it.precio = Math.max(0, Math.round(Number(it.precio) || 0));
  }));
}
preciosNumericos();

// Los gastos y pagos de nómina hechos después de las 7 p. m. quedaban con la fecha del día
// siguiente (hora de Londres). El identificador guarda el momento exacto: se corrigen con él.
[['gastos', () => DB.gastos], ['nomina', () => (DB.nomina && DB.nomina.pagos) || []]].forEach(([clave, lista]) => {
  let corregidos = 0;
  (lista() || []).forEach(g => {
    const m = String((g && g.id) || '').match(/^(?:gst|nom)-(\d{13})$/);
    if (!m) return;
    const real = fechaISOCO(Number(m[1]));
    if (g.fecha !== real) { g.fecha = real; corregidos++; }
  });
  if (corregidos) guardarDB(clave);
});

function obtenerMinutosDiaColombia() {
  try {
    const now = new Date();
    const utcHours = now.getUTCHours();
    const utcMins = now.getUTCMinutes();
    const colHours = (utcHours - 5 + 24) % 24;
    return colHours * 60 + utcMins;
  } catch (e) {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }
}

function verificarEstadoServicios() {
  const mins = obtenerMinutosDiaColombia();
  const abiertoDomicilio = (mins >= 960 && mins <= 1290);
  const abiertoMesaYRecoger = (mins >= 960 && mins <= 1305);
  return { abiertoDomicilio, abiertoMesa: abiertoMesaYRecoger, abiertoRecoger: abiertoMesaYRecoger };
}

app.get('/api/estado-horarios', (req, res) => {
  const st = verificarEstadoServicios();
  res.json({
    domicilio: st.abiertoDomicilio,
    mesa: st.abiertoMesa,
    recoger: st.abiertoRecoger,
    horarios: { domicilio: "4:00 PM a 9:30 PM", mesa: "4:00 PM a 9:45 PM", recoger: "4:00 PM a 9:45 PM" }
  });
});

// Insumos marcados como "empaque de domicilio" se descuentan uno por producto en domicilio, para llevar o Rappi
const esParaLlevar = (modalidad) => modalidad === 'Domicilio' || modalidad === 'Para Llevar' || modalidad === 'Rappi';
const empaques = () => (DB.inventario || []).filter(i => i && i.empaqueDomicilio);

function descontarInventarioPorPedido(items, modalidad) {
  if (!DB.recetas || !DB.inventario) return;

  (items || []).forEach(item => {
    const receta = DB.recetas[item.nombre];
    if (receta) {
      Object.keys(receta).forEach(invId => {
        const insumo = DB.inventario.find(i => i.id === invId);
        if (insumo) insumo.stockActual = Math.max(0, insumo.stockActual - receta[invId]);
      });
    }

    const bebidaInsumo = DB.inventario.find(i => (i.nombre || '').toLowerCase() === (item.nombre || '').toLowerCase());
    if (bebidaInsumo) bebidaInsumo.stockActual = Math.max(0, bebidaInsumo.stockActual - 1);
  });

  if (esParaLlevar(modalidad)) {
    empaques().forEach(e => { e.stockActual = Math.max(0, (Number(e.stockActual) || 0) - (items ? items.length : 1)); });
  }

  guardarDB('inventario');
}

function devolverInventarioCancelado(items, modalidad) {
  if (!DB.recetas || !DB.inventario) return;

  (items || []).forEach(item => {
    const receta = DB.recetas[item.nombre];
    if (receta) {
      Object.keys(receta).forEach(invId => {
        const insumo = DB.inventario.find(i => i.id === invId);
        if (insumo) insumo.stockActual += receta[invId];
      });
    }
    const bebidaInsumo = DB.inventario.find(i => (i.nombre || '').toLowerCase() === (item.nombre || '').toLowerCase());
    if (bebidaInsumo) bebidaInsumo.stockActual += 1;
  });

  if (esParaLlevar(modalidad)) {
    empaques().forEach(e => { e.stockActual = (Number(e.stockActual) || 0) + (items ? items.length : 1); });
  }

  guardarDB('inventario');
}

// ---------- Comisión de Rappi ----------
// Rappi se queda con un porcentaje (por defecto 20 %) de cada pedido. Cada pedido de
// Rappi guarda el valor de la venta (total), la comisión y lo que le queda al negocio (neto).
const pctComisionRappi = () => {
  const n = Number(DB.info && DB.info.comisionRappi);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 20;
};
const esPedidoRappi = p => Boolean(p) && String(p.modalidad || '').toLowerCase().includes('rappi') && !/pauta/i.test(p.metodoPago || '');

function aplicarComisionRappi(p) {
  if (!esPedidoRappi(p)) { delete p.comisionRappi; delete p.comisionRappiPct; delete p.netoRappi; return; }
  const pct = Number.isFinite(Number(p.comisionRappiPct)) ? Number(p.comisionRappiPct) : pctComisionRappi();
  const total = Number(p.total) || 0;
  p.comisionRappiPct = pct;
  p.comisionRappi = Math.round(total * pct / 100);
  p.netoRappi = total - p.comisionRappi;
}

// Para pedidos viejos que no la tienen guardada (o que vienen de la nube sin ese dato)
const comisionRappiDe = p => !esPedidoRappi(p) ? 0
  : (Number.isFinite(Number(p.comisionRappi)) ? Number(p.comisionRappi) : Math.round((Number(p.total) || 0) * pctComisionRappi() / 100));

function registrarPedidoEnSistema(pedidoData) {
  try {
    if (!Array.isArray(DB.clientesFrecuentes)) DB.clientesFrecuentes = [];
    if (!Array.isArray(DB.pedidos)) DB.pedidos = [];
    // Los pedidos traídos de Nextar tienen su propia numeración (#NX...) y no cuentan
    if (!DB.contadorPedido) DB.contadorPedido = DB.pedidos.reduce((m, p) => Math.max(m, numeroDePedido(p)), 0);

    DB.contadorPedido++;
    // Identificador único aunque entren dos pedidos en el mismo instante
    let marca = Date.now();
    while (DB.pedidos.some(p => p && p.id === `ORD-${marca}`)) marca++;
    const nuevoPedido = {
      id: `ORD-${marca}`,
      // PREFIJO_PEDIDOS (opcional) distingue los pedidos de otro equipo, ej. W en el servidor del menú web
      numero: `#${(process.env.PREFIJO_PEDIDOS || '').trim()}${String(DB.contadorPedido).padStart(3, '0')}`,
      fecha: fechaCO(),
      hora: horaCO(),
      timestamp: Date.now(),
      estado: 'PENDIENTE',
      motivoCancelacion: '',
      turnoId: DB.turnoActual ? DB.turnoActual.id : null,
      ...pedidoData
    };

    descontarInventarioPorPedido(nuevoPedido.items || [], nuevoPedido.modalidad);

    if (pedidoData.cliente && pedidoData.cliente.celular && !String(pedidoData.metodoPago).includes('Pauta')) {
      const idx = DB.clientesFrecuentes.findIndex(c => c && c.celular === pedidoData.cliente.celular);
      // Puntos por arepa: las bebidas y los extras sueltos no suman
      const bebidas = new Set((DB.bebidas || []).map(b => String(b.nombre).toLowerCase()));
      const cantArepas = (nuevoPedido.items || []).filter(i => i && !String(i.desc || '').includes('Bebida') &&
        !bebidas.has(String(i.nombre).toLowerCase()) && !/^extra:/i.test(i.nombre || '')).length;
      const factorPuntos = (DB.configPuntos && DB.configPuntos.activo) ? (DB.configPuntos.puntosPorArepa || 1) : 0;
      const puntosGanados = cantArepas * factorPuntos;

      if (idx >= 0) {
        const cli = DB.clientesFrecuentes[idx];
        cli.pedidos += 1;
        if (pedidoData.canjeoPuntos && DB.configPuntos) {
          cli.puntos = Math.max(0, (cli.puntos || 0) - (DB.configPuntos.puntosMinimosParaCanje || 5));
        }
        cli.puntos = (cli.puntos || 0) + puntosGanados;
        cli.direccion = pedidoData.cliente.direccion;
        cli.barrio = pedidoData.cliente.barrio;
      } else {
        DB.clientesFrecuentes.push({
          id: DB.clientesFrecuentes.length + 1,
          nombre: pedidoData.cliente.nombre,
          celular: pedidoData.cliente.celular,
          direccion: pedidoData.cliente.direccion,
          barrio: pedidoData.cliente.barrio,
          pedidos: 1,
          puntos: puntosGanados
        });
      }
      guardarDB('clientesFrecuentes');
    }

    aplicarComisionRappi(nuevoPedido);
    DB.pedidos.unshift(nuevoPedido);
    guardarPedido(nuevoPedido);

    io.emit('pedido-creado', nuevoPedido);
    return nuevoPedido;
  } catch (err) {
    // Si alcanzó a quedar registrado, no se agrega otra vez (se sumaría dos veces)
    const ya = DB.pedidos[0];
    if (ya && ya.items === pedidoData.items && ya.id) { guardarPedido(ya); return ya; }
    const fallback = { id: `ORD-${Date.now()}`, numero: `#${String(Date.now()).slice(-3)}`, total: pedidoData.total || 0, estado: 'PENDIENTE', ...pedidoData };
    DB.pedidos.unshift(fallback);
    guardarPedido(fallback);
    io.emit('pedido-creado', fallback);
    return fallback;
  }
}

// Ventas históricas traídas de Nextar: solo las piden el Admin y el historial
// (no se mandan a cocina, domicilios ni al cargar el POS, para no ponerlos lentos)
const esDeNextar = p => Boolean(p) && (p.origen === 'Nextar' || /^#NX/.test(String(p.numero || '')));
const numeroDePedido = p => (esDeNextar(p) ? 0 : parseInt(String(p.numero || '').replace(/\D/g, '')) || 0);

// ENDPOINTS GENERALES
app.get('/api/data-inicial', (req, res) => {
  // No exponer claves ni el PIN al navegador
  const { usuarios, ...resto } = DB;
  const { pinAdmin, ...infoPublica } = DB.info || {};
  // Sin pedidos: ninguna pantalla los lee de aquí y con el historial pesan varios MB
  res.json({ ...resto, pedidos: [], info: infoPublica });
});
// Filtros para que cada pantalla pida solo lo que muestra (en un equipo lento
// mandar todo el historial a cada pantalla se nota):
//   ?desde=ms&hasta=ms   rango de fecha (timestamp)
//   ?activos=1           solo los que no están entregados ni cancelados
//   ?incluirActivos=1    además del rango, los activos de días anteriores
//   ?modalidad=Domicilio
//   ?soloIds=1           solo los identificadores
//   ?historico=1         incluye los pedidos importados de Nextar
const esActivo = p => p.estado !== 'ENTREGADO' && p.estado !== 'CANCELADO';
app.get('/api/pedidos', (req, res) => {
  const q = req.query;
  let lista = q.historico ? DB.pedidos : DB.pedidos.filter(p => !esDeNextar(p));
  const desde = Number(q.desde) || 0;
  const hasta = Number(q.hasta) || 0;
  if (desde || hasta || q.activos) {
    lista = lista.filter(p => {
      const t = Number(p.timestamp) || 0;
      const enRango = (!desde || t >= desde) && (!hasta || t < hasta);
      if (q.activos) return esActivo(p) && (!(desde || hasta) || enRango);
      return enRango || (q.incluirActivos && esActivo(p));
    });
  }
  if (q.modalidad) lista = lista.filter(p => p.modalidad === q.modalidad);
  res.json(q.soloIds ? lista.map(p => p.id) : lista);
});

app.get('/api/pedido/:id', (req, res) => {
  const p = DB.pedidos.find(x => x.id === req.params.id);
  if (p) return res.json(p);
  res.status(404).json({ error: 'Pedido no encontrado' });
});

const sumaItems = items => (items || []).reduce((a, it) => a + Math.max(0, Math.round(Number(it && it.precio) || 0)), 0);
const descuentoDeCupon = (cup, subtotal) => {
  const valor = Math.max(0, Number(cup.valor) || 0);
  return Math.min(subtotal, Math.round(cup.tipo === 'PORCENTAJE' ? subtotal * valor / 100 : valor));
};
// "Descuento 10%" o "Cupón ARY (15%)" -> 10 / 15
const porcentajeDe = detalle => {
  const m = String(detalle || '').match(/(\d+(?:[.,]\d+)?)\s*%/);
  return m ? Number(m[1].replace(',', '.')) : 0;
};

app.post('/api/pedidos', (req, res) => {
  try {
    const pedidoData = req.body;
    const { abiertoDomicilio, abiertoMesa } = verificarEstadoServicios();
    const esDomicilio = (pedidoData.modalidad === 'Domicilio');
    const esLocalOMesa = (pedidoData.modalidad && (pedidoData.modalidad.includes('Local') || pedidoData.modalidad.includes('Mesa') || pedidoData.modalidad.includes('Recoger')));
    const esPOS = Boolean(pedidoData.cajero || pedidoData.origen === 'POS');

    if (!esPOS && !pedidoData.modoPrueba) {
      if (esDomicilio && !abiertoDomicilio) return res.status(400).json({ ok: false, error: '⛔ El servicio a domicilio opera de 4:00 PM a 9:30 PM.', fueraDeHorario: true });
      if (esLocalOMesa && !abiertoMesa) return res.status(400).json({ ok: false, error: '⛔ La cocina ya cerró la atención en mesa y recoger por hoy (hasta 9:45 PM).', fueraDeHorario: true });
    }

    // Doble clic o reintento por mala conexión: es la misma venta, no se registra otra vez
    if (pedidoData.claveEnvio) {
      const ya = DB.pedidos.slice(0, 300).find(p => p && p.claveEnvio === pedidoData.claveEnvio);
      if (ya) return res.json({ ok: true, id: ya.id, numero: ya.numero, total: ya.total, pedido: ya, repetido: true });
    }
    // Sin caja abierta la venta no quedaría en ningún cierre
    if (esPOS && !DB.turnoActual) {
      return res.status(409).json({ ok: false, sinTurno: true, error: 'No hay un turno de caja abierto. Abre la caja para registrar la venta.' });
    }

    // El total se recalcula aquí (subtotal - descuento) para que no quede un total que
    // no cuadre con los productos, venga del POS o del menú web
    if (Array.isArray(pedidoData.items)) {
      pedidoData.items.forEach(it => { if (it) it.precio = Math.max(0, Math.round(Number(it.precio) || 0)); });
      const subtotal = sumaItems(pedidoData.items);
      if (!esPOS) {
        // Menú web: el descuento lo calcula el servidor con el cupón o los puntos
        const cup = pedidoData.cupon && (DB.cupones || []).find(c => c.activo && String(c.codigo).toUpperCase() === String(pedidoData.cupon).toUpperCase());
        if (cup) pedidoData.descuento = descuentoDeCupon(cup, subtotal);
        else if (pedidoData.canjeoPuntos) pedidoData.descuento = Number(DB.configPuntos && DB.configPuntos.valorDescuentoCanje) || 5000;
      }
      const envio = Math.max(0, Number(pedidoData.costoEnvio) || 0);
      pedidoData.subtotal = subtotal;
      if (String(pedidoData.metodoPago || '').includes('Pauta')) {
        pedidoData.descuento = subtotal + envio;
        pedidoData.total = 0;
      } else {
        pedidoData.descuento = Math.min(subtotal + envio, Math.max(0, Math.round(Number(pedidoData.descuento) || 0)));
        pedidoData.total = subtotal + envio - pedidoData.descuento;
      }
      if (!pedidoData.descuento) { delete pedidoData.cupon; delete pedidoData.descuentoDetalle; }
    }
    // Cupón usado: se cuenta en el admin (Cupones & Puntos VIP)
    if (pedidoData.cupon) {
      const cup = (DB.cupones || []).find(c => String(c.codigo).toUpperCase() === String(pedidoData.cupon).toUpperCase());
      if (cup) { cup.usos = (Number(cup.usos) || 0) + 1; guardarDB('cupones'); }
    }

    // Pago dividido: validar que las partes sumen el total
    const div = Pagos.normalizar(pedidoData.pagos, pedidoData.total);
    if (div.error) return res.status(400).json({ ok: false, error: div.error });
    if (div.pagos) {
      pedidoData.pagos = div.pagos;
      pedidoData.metodoPago = Pagos.textoMetodo(div.pagos);
    } else {
      delete pedidoData.pagos;
    }
    // Efectivo: con cuánto paga y cuánto se devuelve
    if (pedidoData.metodoPago === 'Efectivo' && Number(pedidoData.pagaCon) > 0) {
      pedidoData.pagaCon = Math.round(Number(pedidoData.pagaCon));
      pedidoData.cambio = Math.max(0, pedidoData.pagaCon - (Number(pedidoData.total) || 0));
    } else {
      delete pedidoData.pagaCon; delete pedidoData.cambio;
    }

    // Los pedidos del menú web se asignan al turno por la hora, no por el turno que
    // tenga abierto este servidor (el del restaurante puede ser otro)
    if (!esPOS && process.env.RENDER) pedidoData.turnoId = null;
    const nuevoPedido = registrarPedidoEnSistema(pedidoData);
    res.json({ ok: true, id: nuevoPedido.id, numero: nuevoPedido.numero, total: nuevoPedido.total, pedido: nuevoPedido });
  } catch (err) {
    res.status(500).json({ ok: false, error: 'Error procesando orden' });
  }
});

// EDITAR PEDIDO DESDE EL HISTORIAL (medio de pago, productos y nota general)
app.put('/api/pedidos/:id', (req, res) => {
  const pedido = DB.pedidos.find(p => p.id === req.params.id);
  if (!pedido) return res.status(404).json({ ok: false, error: 'Pedido no encontrado' });

  const { metodoPago, items, notaGeneral, pagos, descuentoDetalle } = req.body || {};
  let { descuento } = req.body || {};
  if (items !== undefined && (!Array.isArray(items) || items.length === 0)) {
    return res.status(400).json({ ok: false, error: 'El pedido debe tener al menos un producto' });
  }

  // Descuento en porcentaje: si cambian los productos (desde el admin), se vuelve a calcular
  const pctDescuento = porcentajeDe(pedido.descuentoDetalle);
  if (Array.isArray(items) && descuento === undefined && pctDescuento && Number(pedido.descuento) > 0 && !String(pedido.metodoPago).includes('Pauta')) {
    descuento = Math.round(sumaItems(items) * pctDescuento / 100);
  }

  // Cuenta dividida al editar (desde el POS): se valida contra el total nuevo ANTES de cambiar nada
  let pagosNuevos = null;
  if (Array.isArray(pagos)) {
    const subtotalNuevo = (Array.isArray(items) ? items : (pedido.items || [])).reduce((a, b) => a + Math.max(0, Number(b.precio) || 0), 0);
    const envio = Number(pedido.costoEnvio) || 0;
    const descuentoBase = typeof descuento === 'number' ? descuento : (String(pedido.metodoPago).includes('Pauta') ? 0 : Number(pedido.descuento) || 0);
    const descuentoNuevo = Math.min(Math.max(0, descuentoBase), subtotalNuevo + envio);
    const div = Pagos.normalizar(pagos, Math.max(0, subtotalNuevo + envio - descuentoNuevo));
    if (div.error) return res.status(400).json({ ok: false, error: div.error });
    pagosNuevos = div.pagos;
  }

  const cancelado = pedido.estado === 'CANCELADO';
  // Cambio de tipo de pedido (ej. se registró como Rappi por error)
  const modAnterior = pedido.modalidad;
  // La forma de pago "Rappi" y el tipo de pedido "Rappi" van juntos: si solo cambia una,
  // el pedido se mostraría de una manera y se sumaría de otra
  const esRappiAhora = String(modAnterior || '').toLowerCase().includes('rappi');
  const metodoPedido = typeof metodoPago === 'string' ? metodoPago.trim() : '';
  if (!req.body.modalidad && metodoPedido && metodoPedido !== pedido.metodoPago && !metodoPedido.includes('Pauta')) {
    if (metodoPedido === 'Rappi' && !esRappiAhora) req.body.modalidad = 'Rappi';
    else if (esRappiAhora && metodoPedido !== 'Rappi') req.body.modalidad = 'Llevar';
  }
  const modNueva = (typeof req.body.modalidad === 'string' && req.body.modalidad.trim() && req.body.modalidad.trim() !== modAnterior)
    ? req.body.modalidad.trim().slice(0, 40) : null;
  if (Array.isArray(items) || modNueva) {
    // Ajustar inventario: devolver lo anterior y descontar lo nuevo
    // (los empaques dependen del tipo de pedido)
    if (!cancelado) devolverInventarioCancelado(pedido.items || [], modAnterior);
    if (Array.isArray(items)) {
      pedido.items = items.map(it => ({
        id: it.id,
        nombre: String(it.nombre || '').trim(),
        precio: Math.max(0, Math.round(Number(it.precio) || 0)),
        extras: Array.isArray(it.extras) ? it.extras : [],
        notas: String(it.notas || '').trim()
      }));
    }
    if (modNueva) {
      pedido.modalidad = modNueva;
      // En la caja, cliente.direccion y cliente.barrio repiten el tipo de pedido
      if (pedido.cliente) {
        if (pedido.cliente.direccion === modAnterior) pedido.cliente.direccion = modNueva;
        if (pedido.cliente.barrio === modAnterior) pedido.cliente.barrio = modNueva;
      }
    }
    if (!cancelado) descontarInventarioPorPedido(pedido.items, pedido.modalidad);
  }
  const eraPauta = String(pedido.metodoPago || '').includes('Pauta');
  if (typeof metodoPago === 'string' && metodoPago.trim() && metodoPago.trim() !== pedido.metodoPago) {
    // Se eligió una sola forma de pago: deja de estar dividido
    pedido.metodoPago = metodoPago.trim();
    delete pedido.pagos; delete pedido.pagaCon; delete pedido.cambio;
  }
  if (typeof notaGeneral === 'string') pedido.notaGeneral = notaGeneral.trim();
  if (pagosNuevos) {
    if (String(pedido.metodoPago).includes('Pauta')) pedido.descuento = 0; // deja de ser cortesía
    pedido.pagos = pagosNuevos;
    pedido.metodoPago = Pagos.textoMetodo(pagosNuevos);
    delete pedido.pagaCon; delete pedido.cambio;
  }

  // Recalcular totales
  pedido.subtotal = (pedido.items || []).reduce((a, b) => a + (Number(b.precio) || 0), 0);
  const envio = Number(pedido.costoEnvio) || 0;
  if (String(pedido.metodoPago).includes('Pauta')) {
    pedido.descuento = pedido.subtotal + envio;
    pedido.total = 0;
  } else {
    if (eraPauta) pedido.descuento = 0; // ya no es cortesía: se cobra completo
    if (typeof descuento === 'number') {
      pedido.descuento = Math.max(0, Math.round(descuento));
      if (typeof descuentoDetalle === 'string') pedido.descuentoDetalle = descuentoDetalle.slice(0, 80);
      if (!pedido.descuento) { delete pedido.descuentoDetalle; delete pedido.cupon; }
    }
    pedido.descuento = Math.min(Number(pedido.descuento) || 0, pedido.subtotal + envio);
    pedido.total = Math.max(0, pedido.subtotal + envio - pedido.descuento);
  }
  // Si cambió el total de un pedido con la cuenta dividida, la diferencia se ajusta en la última parte
  if (Pagos.esDividido(pedido)) {
    const partes = Pagos.desglose(pedido).map(x => ({ ...x }));
    const diferencia = pedido.total - partes.reduce((a, x) => a + (Number(x.monto) || 0), 0);
    const ultima = partes[partes.length - 1];
    if (diferencia && ultima.monto + diferencia > 0) {
      ultima.monto += diferencia;
      if (ultima.pagaCon) ultima.cambio = Math.max(0, ultima.pagaCon - ultima.monto);
      pedido.pagos = partes;
      pedido.metodoPago = Pagos.textoMetodo(partes);
    } else if (diferencia) {
      pedido.metodoPago = 'Efectivo'; // ya no alcanza para dividir: queda en una sola forma
      delete pedido.pagos;
    }
  }
  // Efectivo: con cuánto paga (si se envía); 0 lo quita
  if (req.body && req.body.pagaCon !== undefined) {
    const pagaCon = Math.round(Number(req.body.pagaCon) || 0);
    if (pedido.metodoPago === 'Efectivo' && pagaCon > 0) pedido.pagaCon = pagaCon;
    else delete pedido.pagaCon;
    delete pedido.cambio;
  }
  if (pedido.pagaCon && pedido.pagaCon < pedido.total) { delete pedido.pagaCon; delete pedido.cambio; } // ya no alcanza
  if (pedido.pagaCon) pedido.cambio = pedido.pagaCon - pedido.total;

  aplicarComisionRappi(pedido);
  pedido.editado = { fecha: new Date().toISOString(), por: (req.body && req.body.editadoPor) || 'Admin' };
  guardarPedido(pedido);
  const cierreActualizado = recalcularCierreDe(pedido);

  io.emit('estado-actualizado', { id: pedido.id, nuevoEstado: pedido.estado, pedido });
  res.json({ ok: true, pedido, cierreActualizado });
});

// Endpoint redundante de cancelación segura (REST)
app.post('/api/pedidos/:id/cancelar', (req, res) => {
  const { motivo } = req.body;
  const pedido = DB.pedidos.find(p => p.id === req.params.id);
  if (!pedido) return res.status(404).json({ ok: false, error: 'Pedido no encontrado' });

  if (pedido.estado !== 'CANCELADO') {
    pedido.estado = 'CANCELADO';
    pedido.motivoCancelacion = (motivo || 'Cancelado por cocina').trim();
    devolverInventarioCancelado(pedido.items || [], pedido.modalidad);
    guardarPedido(pedido);
    recalcularCierreDe(pedido);

    io.emit('estado-actualizado', { id: pedido.id, nuevoEstado: 'CANCELADO', pedido });
  }
  res.json({ ok: true, pedido });
});

// CONTABILIDAD: GASTOS DIARIOS
app.get('/api/admin/gastos', (req, res) => res.json(DB.gastos || []));

app.post('/api/admin/gastos', (req, res) => {
  const { descripcion, cantidad, valorUnitario, categoria } = req.body;
  if (!descripcion || !valorUnitario) return res.status(400).json({ error: 'Datos incompletos' });

  const cant = parseFloat(cantidad) || 1;
  const vUnit = parseFloat(valorUnitario) || 0;
  const nuevoGasto = {
    id: `gst-${Date.now()}`,
    fecha: fechaISOCO(),
    hora: horaCO(),
    descripcion: descripcion.trim(),
    cantidad: cant,
    valorUnitario: vUnit,
    valorTotal: Math.round(cant * vUnit),
    categoria: categoria || 'General'
  };

  DB.gastos.unshift(nuevoGasto);
  guardarDB('gastos');
  res.json({ ok: true, gasto: nuevoGasto, gastos: DB.gastos });
});

app.delete('/api/admin/gastos/:id', (req, res) => {
  const idx = DB.gastos.findIndex(g => g.id === req.params.id);
  if (idx !== -1) {
    DB.gastos.splice(idx, 1);
    guardarDB('gastos');
    res.json({ ok: true });
  } else res.status(404).json({ error: 'Gasto no encontrado' });
});

// CONTABILIDAD: NÓMINA DE EMPLEADOS
app.get('/api/admin/nomina', (req, res) => res.json(DB.nomina || { empleados: [], pagos: [] }));

app.post('/api/admin/nomina/empleados', (req, res) => {
  const { nombre, cargo, telefono, pagoTurno } = req.body;
  if (!nombre) return res.status(400).json({ error: 'Nombre requerido' });

  const nuevoEmp = {
    id: Date.now(),
    nombre: nombre.trim(),
    cargo: cargo || 'Operativo',
    telefono: telefono || '',
    pagoTurno: parseFloat(pagoTurno) || 0
  };

  DB.nomina.empleados.push(nuevoEmp);
  guardarDB('nomina');
  res.json({ ok: true, empleado: nuevoEmp, empleados: DB.nomina.empleados });
});

app.delete('/api/admin/nomina/empleados/:id', (req, res) => {
  const idx = DB.nomina.empleados.findIndex(e => e.id === parseInt(req.params.id));
  if (idx !== -1) {
    DB.nomina.empleados.splice(idx, 1);
    guardarDB('nomina');
    res.json({ ok: true });
  } else res.status(404).json({ error: 'No encontrado' });
});

app.post('/api/admin/nomina/pagos', (req, res) => {
  const { empleadoId, monto, concepto } = req.body;
  const emp = DB.nomina.empleados.find(e => e.id === parseInt(empleadoId));
  if (!emp || !monto) return res.status(400).json({ error: 'Datos incompletos' });

  const nuevoPago = {
    id: `nom-${Date.now()}`,
    fecha: fechaISOCO(),
    hora: horaCO(),
    empleadoId: emp.id,
    empleadoNombre: emp.nombre,
    cargo: emp.cargo,
    monto: parseFloat(monto) || 0,
    concepto: concepto || 'Pago de turno'
  };

  DB.nomina.pagos.unshift(nuevoPago);
  guardarDB('nomina');
  res.json({ ok: true, pago: nuevoPago, pagos: DB.nomina.pagos });
});

app.delete('/api/admin/nomina/pagos/:id', (req, res) => {
  const idx = DB.nomina.pagos.findIndex(p => p.id === req.params.id);
  if (idx !== -1) {
    DB.nomina.pagos.splice(idx, 1);
    guardarDB('nomina');
    res.json({ ok: true });
  } else res.status(404).json({ error: 'Pago no encontrado' });
});

// BACKUP Y RESTORE COMPLETO
app.get('/api/admin/backup', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename=Backup_Ary_La_Arepa_${new Date().toISOString().split('T')[0]}.json`);
  res.json(DB);
});

// IMPORTAR PEDIDOS RECUPERADOS: agrega pedidos sin borrar nada (los repetidos se saltan).
// También acepta cierres de caja (ej. los traídos de Nextar).
app.post('/api/admin/importar-pedidos', (req, res) => {
  const lista = req.body && Array.isArray(req.body.pedidos) ? req.body.pedidos : [];
  const cierres = req.body && Array.isArray(req.body.cierres) ? req.body.cierres : [];
  if (lista.length === 0 && cierres.length === 0) return res.status(400).json({ ok: false, error: 'El archivo no tiene pedidos para importar' });

  if (cierres.some(c => !c || !c.id || !Number.isFinite(Number(c.aperturaTs)))) return res.status(400).json({ ok: false, error: 'Hay un cierre de caja inválido en el archivo' });
  const agregados = [], repetidos = [];
  const existentes = new Set(DB.pedidos.map(x => x.id));
  for (const p of lista) {
    const valido = p && p.id && p.numero && Array.isArray(p.items) && Number.isFinite(Number(p.total));
    if (!valido) return res.status(400).json({ ok: false, error: `Pedido inválido en el archivo: ${p && p.numero}` });
    if (existentes.has(p.id)) { repetidos.push(p.numero); continue; }
    existentes.add(p.id);
    const nuevo = { ...p, total: Number(p.total), subtotal: Number(p.subtotal) || 0, timestamp: Number(p.timestamp) || Date.now() };
    DB.pedidos.push(nuevo);
    agregados.push(nuevo);
  }

  if (agregados.length) {
    DB.pedidos.sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
    // Evitar que los pedidos nuevos repitan números de los recuperados (los de Nextar tienen su propia numeración)
    const maxNumero = DB.pedidos.reduce((m, p) => Math.max(m, numeroDePedido(p)), 0);
    DB.contadorPedido = Math.max(Number(DB.contadorPedido) || 0, maxNumero);
    guardarArchivoLocal();
    sync.marcarPedidos(agregados.map(p => p.id));
  }

  let cierresAgregados = 0;
  if (cierres.length) {
    if (!Array.isArray(DB.historialTurnos)) DB.historialTurnos = [];
    const ids = new Set(DB.historialTurnos.map(c => c && c.id));
    cierres.forEach(c => { if (!ids.has(c.id)) { DB.historialTurnos.push(c); ids.add(c.id); cierresAgregados++; } });
    if (cierresAgregados) {
      DB.historialTurnos.sort((a, b) => (Number(b.aperturaTs) || 0) - (Number(a.aperturaTs) || 0));
      guardarDB('historialTurnos');
    }
  }
  res.json({
    ok: true,
    agregados: agregados.length,
    repetidos: repetidos.length,
    totalAgregado: agregados.filter(p => p.estado !== 'CANCELADO').reduce((a, p) => a + p.total, 0),
    cierresAgregados,
    cierresRepetidos: cierres.length - cierresAgregados
  });
});

app.post('/api/admin/restore', (req, res) => {
  try {
    const backupData = req.body;
    if (!backupData || !backupData.info || !Array.isArray(backupData.productos)) {
      return res.status(400).json({ error: 'Archivo de backup no válido' });
    }

    DB = { ...DB_DEFAULT, ...backupData };
    guardarDB();
    sync.marcarTodo(); // subir a la nube lo restaurado

    console.log("✓ Base de datos restaurada completamente desde backup.");
    res.json({ ok: true, mensaje: 'Base de datos restaurada con éxito' });
  } catch (err) {
    res.status(500).json({ error: 'Error al restaurar backup: ' + err.message });
  }
});

// Endpoints estándar de gestión
// Porcentaje que cobra Rappi (solo para pedidos nuevos: los ya hechos guardan el suyo)
app.post('/api/admin/comision-rappi', (req, res) => {
  const pct = Number(req.body && req.body.pct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return res.status(400).json({ ok: false, error: 'El porcentaje debe estar entre 0 y 100' });
  DB.info = { ...(DB.info || {}), comisionRappi: Math.round(pct * 100) / 100 };
  guardarDB('info');
  res.json({ ok: true, comisionRappi: DB.info.comisionRappi });
});

app.post('/api/admin/config-puntos', (req, res) => {
  const { puntosPorArepa, puntosMinimosParaCanje, valorDescuentoCanje, activo } = req.body;
  DB.configPuntos = {
    puntosPorArepa: parseInt(puntosPorArepa) || 1,
    puntosMinimosParaCanje: parseInt(puntosMinimosParaCanje) || 5,
    valorDescuentoCanje: parseInt(valorDescuentoCanje) || 5000,
    activo: activo !== false
  };
  guardarDB('configPuntos');
  res.json({ ok: true, configPuntos: DB.configPuntos });
});

app.post('/api/admin/clientes/:id/puntos', (req, res) => {
  const cliente = DB.clientesFrecuentes.find(c => c && c.id === parseInt(req.params.id));
  if (cliente) {
    cliente.puntos = Math.max(0, parseInt(req.body.puntos) || 0);
    guardarDB('clientesFrecuentes');
    res.json({ ok: true, cliente });
  } else res.status(404).json({ error: 'No encontrado' });
});

app.post('/api/admin/verificar-pin', (req, res) => {
  if (req.body.pin === (DB.info.pinAdmin || "1234")) res.json({ ok: true });
  else res.status(401).json({ ok: false, error: 'PIN incorrecto' });
});

app.post('/api/admin/cambiar-pin', (req, res) => {
  const { pinActual, nuevoPin } = req.body;
  if (pinActual !== (DB.info.pinAdmin || "1234")) return res.status(401).json({ error: 'PIN actual no coincide' });
  // El teclado del panel verifica el PIN al llegar a 4 números: debe ser de 4 dígitos exactos
  if (!/^\d{4}$/.test(String(nuevoPin || '').trim())) return res.status(400).json({ error: 'El PIN debe tener exactamente 4 números' });

  DB.info.pinAdmin = nuevoPin.trim();
  const u = DB.usuarios.find(x => x.rol === 'ADMIN');
  if (u) u.clave = nuevoPin.trim();
  guardarDB('info');
  guardarDB('usuarios');
  res.json({ ok: true });
});

app.post('/api/admin/inventario', (req, res) => {
  if (Array.isArray(req.body.inventario)) { DB.inventario = req.body.inventario; guardarDB('inventario'); res.json({ ok: true }); }
  else res.status(400).json({ error: 'Inválido' });
});

// Recetas: { "Nombre de la arepa": { "inv-id": cantidad, ... } }
app.post('/api/admin/recetas', (req, res) => {
  const r = req.body && req.body.recetas;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return res.status(400).json({ ok: false, error: 'Inválido' });
  const limpias = {};
  Object.keys(r).forEach(plato => {
    const fila = {};
    Object.keys(r[plato] || {}).forEach(id => { const n = parseFloat(r[plato][id]); if (n > 0) fila[id] = n; });
    if (Object.keys(fila).length) limpias[plato] = fila;
  });
  DB.recetas = limpias;
  guardarDB('recetas');
  res.json({ ok: true });
});

// Número de mesas (para los QR de las mesas y el POS)
app.post('/api/admin/mesas', (req, res) => {
  const n = parseInt(req.body && req.body.numeroMesas);
  if (!(n >= 1 && n <= 200)) return res.status(400).json({ ok: false, error: 'El número de mesas debe estar entre 1 y 200' });
  DB.info.numeroMesas = n;
  guardarDB('info');
  res.json({ ok: true, numeroMesas: n });
});

app.post('/api/cupones/validar', (req, res) => {
  const cup = DB.cupones.find(c => c.codigo.toUpperCase() === (req.body.codigo || '').trim().toUpperCase() && c.activo);
  if (!cup) return res.status(404).json({ error: 'Cupón no válido' });
  const descuento = descuentoDeCupon(cup, Math.max(0, Number(req.body.subtotal) || 0));
  res.json({ ok: true, cupon: cup, descuento });
});

app.post('/api/admin/cupones', (req, res) => {
  if (Array.isArray(req.body.cupones)) { DB.cupones = req.body.cupones; guardarDB('cupones'); res.json({ ok: true }); }
  else res.status(400).json({ error: 'Inválido' });
});

app.post('/api/admin/barrios', (req, res) => {
  if (Array.isArray(req.body.barrios)) { DB.barrios = req.body.barrios; guardarDB('barrios'); res.json({ ok: true }); }
  else res.status(400).json({ error: 'Inválido' });
});

app.post('/api/admin/productos', (req, res) => {
  if (Array.isArray(req.body.productos)) { DB.productos = req.body.productos; preciosNumericos(); guardarDB('productos'); res.json({ ok: true }); }
  else res.status(400).json({ error: 'Inválido' });
});

app.post('/api/admin/extras', (req, res) => {
  if (Array.isArray(req.body.extras)) { DB.extras = req.body.extras; preciosNumericos(); guardarDB('extras'); res.json({ ok: true }); }
  else res.status(400).json({ error: 'Inválido' });
});

app.post('/api/admin/bebidas', (req, res) => {
  if (Array.isArray(req.body.bebidas)) { DB.bebidas = req.body.bebidas; preciosNumericos(); guardarDB('bebidas'); res.json({ ok: true }); }
  else res.status(400).json({ error: 'Inválido' });
});

// Usuarios: nunca se envían las claves al navegador
const usuarioPublico = u => ({ id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol });

app.get('/api/usuarios', (req, res) => res.json((DB.usuarios || []).map(usuarioPublico)));

app.post('/api/usuarios', (req, res) => {
  const usuario = String(req.body.usuario || '').trim().toLowerCase();
  const clave = String(req.body.clave || '').trim();
  const nombre = String(req.body.nombre || '').trim();
  if (!usuario || !clave || !nombre) return res.status(400).json({ ok: false, error: 'Nombre, usuario y clave son obligatorios' });
  if (clave.length < 4) return res.status(400).json({ ok: false, error: 'La clave debe tener mínimo 4 caracteres' });
  if (!Array.isArray(DB.usuarios)) DB.usuarios = [];
  if (DB.usuarios.some(u => String(u.usuario).toLowerCase() === usuario)) {
    return res.status(400).json({ ok: false, error: 'Ese usuario ya existe' });
  }
  const nuevo = { id: Date.now(), usuario, clave, nombre, rol: 'CAJERO' };
  DB.usuarios.push(nuevo);
  guardarDB('usuarios');
  res.json({ ok: true, usuario: usuarioPublico(nuevo) });
});

app.put('/api/usuarios/:id', (req, res) => {
  const u = (DB.usuarios || []).find(x => x.id === parseInt(req.params.id));
  if (!u) return res.status(404).json({ ok: false, error: 'Usuario no encontrado' });
  const clave = String(req.body.clave || '').trim();
  const nombre = String(req.body.nombre || '').trim();
  if (clave) {
    if (clave.length < 4) return res.status(400).json({ ok: false, error: 'La clave debe tener mínimo 4 caracteres' });
    if (u.rol === 'ADMIN' && !/^\d{4}$/.test(clave)) return res.status(400).json({ ok: false, error: 'La clave del administrador es el PIN del panel: deben ser 4 números' });
    u.clave = clave;
    if (u.rol === 'ADMIN') DB.info.pinAdmin = clave;
  }
  if (nombre) u.nombre = nombre;
  guardarDB('usuarios');
  if (u.rol === 'ADMIN') guardarDB('info');
  res.json({ ok: true, usuario: usuarioPublico(u) });
});

app.delete('/api/usuarios/:id', (req, res) => {
  const idx = DB.usuarios.findIndex(u => u.id === parseInt(req.params.id));
  if (idx !== -1 && DB.usuarios[idx].rol !== 'ADMIN') {
    DB.usuarios.splice(idx, 1);
    guardarDB('usuarios');
    res.json({ ok: true });
  } else res.status(403).json({ ok: false, error: 'No permitido' });
});

app.post('/api/cajero/login', (req, res) => {
  const user = DB.usuarios.find(u => String(u.usuario).toLowerCase() === String(req.body.usuario || '').trim().toLowerCase() && String(u.clave) === String(req.body.clave || '').trim());
  if (user) res.json({ ok: true, usuario: usuarioPublico(user) });
  else res.status(401).json({ ok: false, error: 'Credenciales inválidas' });
});

// CAJA
const horaCO = () => new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' });
const fechaCO = (ts = Date.now()) => new Date(ts).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' });
// AAAA-MM-DD en hora de Colombia (toISOString usa la hora de Londres: desde las 7 p. m. ya es "mañana")
function fechaISOCO(ts = Date.now()) { return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }); }

function clasificarPago(metodo) {
  const m = String(metodo || '').toLowerCase();
  if (m.includes('pauta')) return 'pauta';
  if (m.includes('rappi')) return 'rappi';
  if (m.includes('nequi') || m.includes('bre-b') || m.includes('transfer') || m.includes('qr') || m.includes('daviplata') || m.includes('tarjeta')) return 'digital';
  return 'efectivo';
}

// Un pedido de un turno ya cerrado cambió (ej. su forma de pago): se recalcula ese
// cierre de caja para que cuadre. Solo cierres hechos en este programa (no importados).
function recalcularCierreDe(pedido) {
  if (!pedido || (DB.turnoActual && perteneceATurno(pedido, DB.turnoActual))) return false;
  const cierre = (DB.historialTurnos || []).find(c => c && String(c.id).startsWith('TURNO-') && c.aperturaTs && perteneceATurno(pedido, c));
  if (!cierre) return false;
  Object.assign(cierre, calcularResumenTurno(cierre), {
    corregido: { fecha: new Date().toISOString(), pedido: pedido.numero, por: (pedido.editado && pedido.editado.por) || '' }
  });
  guardarDB('historialTurnos');
  return true;
}

// Un pedido pertenece al turno si tiene su id; los pedidos sin turno (menú web, o
// recuperados de la nube) se asignan por la hora. "desdeTs" incluye los pedidos web de
// ese día que llegaron antes de abrir la caja.
function perteneceATurno(p, turno) {
  if (p.turnoId) return p.turnoId === turno.id;
  if (!turno.aperturaTs) return false;
  if (turno.estado === 'CERRADA' && !turno.cierreTs) return false; // cierres viejos sin hora exacta
  const t = Number(p.timestamp);
  return t >= (turno.desdeTs || turno.aperturaTs) && (!turno.cierreTs || t < turno.cierreTs);
}

function calcularResumenTurno(turno, pedidos) {
  const pedidosTurno = pedidos || (DB.pedidos || []).filter(p => p && !esDeNextar(p) && p.estado !== 'CANCELADO' && perteneceATurno(p, turno));

  const r = { efectivo: 0, digital: 0, rappi: 0, pauta: 0, comisionRappi: 0 };
  const pctsRappi = new Set();
  pedidosTurno.forEach(p => {
    if (clasificarPago(p.metodoPago) === 'pauta') { r.pauta += 1; return; }
    r.comisionRappi += comisionRappiDe(p);
    if (esPedidoRappi(p)) pctsRappi.add(Number.isFinite(Number(p.comisionRappiPct)) ? Number(p.comisionRappiPct) : pctComisionRappi());
    // Pagos divididos: cada parte suma en su forma de pago
    Pagos.desglose(p).forEach(parte => {
      const tipo = clasificarPago(parte.metodo);
      if (tipo !== 'pauta') r[tipo] += Number(parte.monto) || 0;
    });
  });

  const baseInicial = Number(turno.baseInicial) || 0;
  return {
    ventasEfectivo: r.efectivo,
    ventasDigital: r.digital,
    ventasRappi: r.rappi,                       // lo que se vendió por Rappi
    comisionRappi: r.comisionRappi,             // lo que se queda Rappi
    ventasRappiNeto: r.rappi - r.comisionRappi, // lo que le queda al negocio
    // El % solo si todos los pedidos de Rappi del turno usaron el mismo
    comisionRappiPct: pctsRappi.size === 1 ? [...pctsRappi][0] : null,
    ventasPauta: r.pauta,
    totalVentasBruto: r.efectivo + r.digital + r.rappi,
    totalVentas: r.efectivo + r.digital + r.rappi - r.comisionRappi, // ya sin la comisión de Rappi
    totalEnCajaEsperado: baseInicial + r.efectivo,
    totalCajaEsperado: baseInicial + r.efectivo,
    totalPedidos: pedidosTurno.length
  };
}

// En Render el disco se borra en cada reinicio y se perdía el turno abierto: las ventas
// hechas antes del reinicio no quedaban en ningún cierre. Ahí el turno se guarda en la nube.
function guardarTurnoNube() {
  if (!process.env.RENDER) return;
  DB.turnoWeb = DB.turnoActual ? { ...DB.turnoActual } : { id: '' };
  guardarDB('turnoWeb');
}
function recuperarTurnoNube() {
  const t = DB.turnoWeb;
  if (!process.env.RENDER || DB.turnoActual || !t || !t.id) return;
  if ((DB.historialTurnos || []).some(c => c && c.id === t.id)) return;
  DB.turnoActual = { ...t };
  console.log(`✓ Turno de caja recuperado de la nube (${t.cajero}, ${t.horaApertura})`);
}

app.post('/api/caja/abrir', (req, res) => {
  if (DB.turnoActual) return res.json({ ok: true, turno: DB.turnoActual, yaAbierto: true });
  DB.turnoActual = {
    id: `TURNO-${Date.now()}`,
    cajero: req.body.cajeroNombre || 'Cajero',
    baseInicial: Math.max(0, Math.round(Number(req.body.baseInicial) || 0)),
    aperturaTs: Date.now(),
    // Desde el último cierre o el comienzo del día (lo más reciente)
    desdeTs: Math.max(
      Date.parse(`${fechaISOCO()}T00:00:00-05:00`),
      ...(DB.historialTurnos || []).map(c => Number(c && c.cierreTs) || 0)
    ),
    horaApertura: horaCO(),
    fecha: fechaCO(),
    estado: 'ABIERTA'
  };
  guardarTurnoNube();
  guardarDB();
  res.json({ ok: true, turno: DB.turnoActual });
});

app.get('/api/caja/resumen', (req, res) => {
  if (!DB.turnoActual) return res.json({ turnoActivo: false });
  res.json({ turnoActivo: true, turno: DB.turnoActual, ...calcularResumenTurno(DB.turnoActual) });
});

// Al cerrar la caja, lo que quedó sin marcar en cocina pasa a ENTREGADO: los pedidos de
// ese turno y los viejos que nadie marcó (más de 12 horas). No cambia ningún valor, y los
// pedidos recientes de otro turno que siga abierto en otro equipo no se tocan.
function completarPendientes(turno) {
  const viejo = Date.now() - 12 * 60 * 60 * 1000;
  const pendientes = (DB.pedidos || []).filter(p => p && !esDeNextar(p) && esActivo(p) &&
    (perteneceATurno(p, turno) || Number(p.timestamp) < viejo));
  if (!pendientes.length) return 0;
  pendientes.forEach(p => { p.estado = 'ENTREGADO'; });
  guardarArchivoLocal();
  sync.marcarPedidos(pendientes.map(p => p.id));
  pendientes.forEach(p => io.emit('estado-actualizado', { id: p.id, nuevoEstado: 'ENTREGADO', pedido: p }));
  return pendientes.length;
}

app.post('/api/caja/cerrar', (req, res) => {
  if (!DB.turnoActual) return res.status(400).json({ ok: false, error: 'Sin turno' });
  const turnoCerrado = {
    ...DB.turnoActual,
    ...calcularResumenTurno(DB.turnoActual),
    horaCierre: horaCO(),
    cierreTs: Date.now(),
    estado: 'CERRADA'
  };
  turnoCerrado.pedidosCompletados = completarPendientes(DB.turnoActual);
  if (!Array.isArray(DB.historialTurnos)) DB.historialTurnos = [];
  DB.historialTurnos.unshift(turnoCerrado);
  DB.turnoActual = null;
  guardarTurnoNube();
  guardarDB('historialTurnos');
  res.json({ ok: true, resumenCierre: turnoCerrado });
});

// Historial de caja para el administrador. No cambia lo guardado; agrega lo que faltaba ver:
// - los días que cubre cada cierre (una caja puede quedar abierta de un día para otro)
// - la comisión de Rappi en cierres viejos que se guardaron sin ella
// - ventas que no tienen cierre: el turno abierto, turnos que nunca se cerraron y
//   pedidos hechos sin caja abierta
function historialDeCaja() {
  const cierres = (DB.historialTurnos || []).filter(c => c && c.id);
  const abierto = DB.turnoActual;
  const conHora = [abierto, ...cierres.filter(c => String(c.id).startsWith('TURNO-'))].filter(Boolean);
  const grupos = new Map();
  (DB.pedidos || []).forEach(p => {
    if (!p || esDeNextar(p)) return;
    const turno = p.turnoId ? null : conHora.find(t => perteneceATurno(p, t));
    const id = p.turnoId || (turno ? turno.id : `DIA-${fechaISOCO(Number(p.timestamp))}`);
    if (!grupos.has(id)) grupos.set(id, { validos: [], cancelados: 0 });
    if (p.estado === 'CANCELADO') grupos.get(id).cancelados++;
    else grupos.get(id).validos.push(p);
  });

  const ventasPorDia = pedidos => {
    const dias = {};
    pedidos.forEach(p => {
      const k = fechaISOCO(Number(p.timestamp));
      const d = dias[k] = dias[k] || { dia: k, pedidos: 0, total: 0 };
      d.pedidos++;
      d.total += (Number(p.total) || 0) - comisionRappiDe(p);
    });
    return Object.values(dias).sort((a, b) => (a.dia < b.dia ? -1 : 1));
  };

  const lista = cierres.map(c => {
    const g = grupos.get(c.id);
    const r = { ...c };
    if (c.cierreTs && !c.nextar) r.fechaCierre = fechaCO(Number(c.cierreTs));
    if (!g) return r;
    r.cancelados = g.cancelados;
    r.ventasPorDia = ventasPorDia(g.validos);
    if (c.comisionRappi === undefined || c.totalPedidos === undefined) {
      // Solo se completa si los pedidos suman exactamente lo que se guardó al cerrar
      const calc = calcularResumenTurno(c, g.validos);
      const guardado = (Number(c.ventasEfectivo) || 0) + (Number(c.ventasDigital) || 0) + (Number(c.ventasRappi) || 0);
      if (calc.totalVentasBruto === guardado) Object.assign(r, calc);
    }
    return r;
  });

  const conCierre = new Set(cierres.map(c => c.id));
  if (abierto && !conCierre.has(abierto.id) && !grupos.has(abierto.id)) grupos.set(abierto.id, { validos: [], cancelados: 0 });
  grupos.forEach((g, id) => {
    if (conCierre.has(id)) return;
    const esActual = Boolean(abierto && abierto.id === id);
    if (!g.validos.length && !esActual) return;
    const tiempos = g.validos.map(p => Number(p.timestamp) || 0);
    const web = DB.turnoWeb && DB.turnoWeb.id === id ? DB.turnoWeb : null; // abierto en la página en línea
    const turno = esActual ? abierto : web;
    const marca = String(id).match(/^TURNO-(\d{13})$/);
    const ts = turno ? turno.aperturaTs : marca ? Number(marca[1]) : Math.min(...tiempos);
    const r = {
      ...calcularResumenTurno(turno || {}, g.validos),
      id, aperturaTs: ts, fecha: fechaCO(ts),
      horaApertura: turno || marca ? new Date(ts).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' }) : '',
      cajero: (turno && turno.cajero) || (g.validos.find(p => p.cajero) || {}).cajero || '',
      baseInicial: turno ? turno.baseInicial : null,
      cancelados: g.cancelados,
      ventasPorDia: ventasPorDia(g.validos),
      // Con ventas recientes puede seguir abierto en otro equipo
      situacion: esActual ? 'abierto'
        : web || (marca && Date.now() - Math.max(...tiempos) < 18 * 60 * 60 * 1000) ? 'otro-equipo'
        : marca ? 'sin-cierre' : 'sin-turno'
    };
    if (!turno) { r.totalEnCajaEsperado = null; r.totalCajaEsperado = null; } // no se sabe la base
    lista.push(r);
  });
  return lista.sort((a, b) => (Number(b.aperturaTs) || 0) - (Number(a.aperturaTs) || 0));
}

app.get('/api/caja/historial', (req, res) => res.json(historialDeCaja()));

// SINCRONIZACIÓN CON LA NUBE
app.get('/api/sync/estado', (req, res) => {
  const os = require('os');
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${PORT}`);
  // En Render (disco que se borra) la nube es obligatoria
  res.json({ ...sync.obtenerEstado(), nubeObligatoria: Boolean(process.env.RENDER), direccionesLocales: ips });
});

app.post('/api/sync/ahora', async (req, res) => {
  await sync.ciclo().catch(() => {});
  res.json(sync.obtenerEstado());
});

app.post('/api/admin/sync/config', async (req, res) => {
  try {
    const { supabaseUrl, supabaseKey } = req.body || {};
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(String(supabaseUrl || '').trim())) {
      return res.status(400).json({ ok: false, error: 'La URL debe ser como https://xxxx.supabase.co' });
    }
    const estado = await sync.configurar({ supabaseUrl, supabaseKey });
    res.json({ ok: true, ...estado });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// BOT DE WHATSAPP (respuestas fijas, ver bot.js)
const crearBot = require('./bot');
const bot = crearBot({
  getDB: () => DB,
  registrarPedido: registrarPedidoEnSistema,
  horarios: verificarEstadoServicios
});

// Conexión con WhatsApp (API oficial de Meta, coexistencia con la app del celular)
const crearWhatsapp = require('./whatsapp');
const whatsapp = crearWhatsapp({
  bot,
  getConfig: () => (DB.info && DB.info.botWhatsapp) || {},
  guardarConfig: (cfg) => { DB.info = { ...(DB.info || {}), botWhatsapp: cfg }; guardarDB('info'); },
  verificarPin: (pin) => Boolean(pin) && String(pin) === String((DB.info && DB.info.pinAdmin) || '1234')
});
whatsapp.registrarRutas(app);

app.post('/api/bot/chat', (req, res) => {
  try {
    const { celular, mensaje, modoPrueba } = req.body || {};
    const respuesta = bot.responder(celular, mensaje, { modoPrueba: Boolean(modoPrueba) });
    res.json({ ok: true, respuesta });
  } catch (err) {
    console.error('⚠️ Error en bot:', err);
    res.json({ ok: false, respuesta: 'Uy, tuve un problema procesando tu mensaje 😅. Intenta de nuevo o escribe *asesor*.' });
  }
});

// Sockets
io.on('connection', (socket) => {
  socket.on('nuevo-pedido', (pedidoData) => {
    // Respaldo del menú web cuando falló el envío normal: puede que sí hubiera llegado
    const ya = pedidoData && pedidoData.claveEnvio && DB.pedidos.slice(0, 300).find(p => p && p.claveEnvio === pedidoData.claveEnvio);
    if (ya) return socket.emit('confirmacion-pedido', { id: ya.id, numero: ya.numero });
    const nuevoPedido = registrarPedidoEnSistema(pedidoData);
    socket.emit('confirmacion-pedido', { id: nuevoPedido.id, numero: nuevoPedido.numero });
  });

  socket.on('cambiar-estado', ({ id, nuevoEstado }) => {
    const pedido = DB.pedidos.find(p => p.id === id);
    if (pedido) {
      const antes = pedido.estado;
      pedido.estado = nuevoEstado;
      guardarPedido(pedido);
      if (antes !== nuevoEstado && (antes === 'CANCELADO' || nuevoEstado === 'CANCELADO')) {
        if (nuevoEstado === 'CANCELADO') devolverInventarioCancelado(pedido.items || [], pedido.modalidad);
        else descontarInventarioPorPedido(pedido.items || [], pedido.modalidad);
        recalcularCierreDe(pedido);
      }
      io.emit('estado-actualizado', { id, nuevoEstado, pedido });
    }
  });

  // CORREGIDO: Se resolvió el bug de variable `nuevoEstado` indefinida y se permite cancelar órdenes activas
  socket.on('cancelar-comanda-cocina', ({ id, motivo }) => {
    const pedido = DB.pedidos.find(p => p.id === id);
    if (pedido && pedido.estado !== 'CANCELADO') {
      pedido.estado = 'CANCELADO';
      pedido.motivoCancelacion = (motivo || 'Rechazado por cocina').trim();
      devolverInventarioCancelado(pedido.items || [], pedido.modalidad);
      guardarPedido(pedido);
      recalcularCierreDe(pedido);

      io.emit('estado-actualizado', { 
        id, 
        nuevoEstado: 'CANCELADO', 
        pedido 
      });
    }
  });
});

// Puerto: si se definió PORT (Render) se usa ese exacto; si no, se prueba 3000
// y, si está ocupado por otro programa, los siguientes (3001, 3002...)
const PUERTO_FIJO = Boolean(process.env.PORT);
let PORT = Number(process.env.PORT) || 3000;

const iniciado = new Promise((resolve, reject) => {
  const intentar = (puerto, restantes) => {
    PORT = puerto;
    const alFallar = (err) => {
      server.off('listening', alEscuchar); // que no se dispare luego con el puerto equivocado
      if (err.code === 'EADDRINUSE' && !PUERTO_FIJO && restantes > 0) {
        console.warn(`⚠️ El puerto ${puerto} está ocupado, probando el ${puerto + 1}...`);
        return intentar(puerto + 1, restantes - 1);
      }
      console.error(err.code === 'EADDRINUSE'
        ? `⛔ El puerto ${puerto} ya está en uso. ¿El programa ya está abierto?`
        : `⛔ Error del servidor: ${err.message}`);
      reject(err);
    };
    const alEscuchar = () => {
      server.off('error', alFallar);
      server.on('error', (err) => console.error('⛔ Error del servidor:', err.message));
      console.log(`✓ Servidor activo en puerto ${puerto}`);
      sync.iniciar();
      resolve(puerto);
    };
    server.once('error', alFallar);
    server.once('listening', alEscuchar);
    server.listen(puerto, '0.0.0.0');
  };
  intentar(PORT, 10);
});
iniciado.catch(() => {}); // el error ya se mostró arriba

// El programa de escritorio (main.js) espera esta promesa para saber el puerto
module.exports = { iniciado };
