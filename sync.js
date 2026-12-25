// sync.js - Sincronización automática con la nube (Supabase)
//
// El programa siempre trabaja con los datos locales (data.json), con o sin
// internet. Cada cambio queda anotado en una cola (sync-pendiente.json) y
// se envía a la nube cuando hay conexión. También se descargan los pedidos
// y la configuración que se hayan hecho desde otros equipos (ej. el menú web).
//
// Se usa la API REST de Supabase directamente (sin librerías externas),
// así funciona con cualquier versión de Node/Electron.

const fs = require('fs');
const path = require('path');
const Pagos = require('./pagos');

const INTERVALO_MS = 20 * 1000;        // revisar cada 20 segundos
const ESPERA_TRAS_CAMBIO_MS = 1500;    // enviar poco después de un cambio
const TIMEOUT_MS = 12 * 1000;

// Claves de configuración que se comparten con la nube
const CLAVES_CONFIG = [
  'info', 'configPuntos', 'gastos', 'nomina', 'usuarios', 'clientesFrecuentes',
  'cupones', 'inventario', 'recetas', 'barrios', 'productos', 'extras', 'bebidas',
  'historialTurnos', 'turnoWeb'
];

// Columnas sin las cuales se puede seguir sincronizando (si la tabla de la nube
// no las tiene, el pedido se sube sin ellas y se avisa en el admin).
// Solo id, numero, timestamp, items, total y estado son obligatorias.
const COLUMNAS_OPCIONALES = [
  'nota_general', 'editado', 'pagos', 'motivo_cancelacion', 'turno_id', 'origen',
  'costo_envio', 'descuento', 'subtotal', 'metodo_pago', 'modalidad', 'cliente', 'fecha', 'hora'
];

// ---------- Combinar cambios de dos equipos (mezcla de 3 vías) ----------
// base = última versión que este equipo y la nube tenían en común
// local = cómo está aquí, remoto = cómo está en la nube.
// Lo que cambió solo en un lado se conserva; si ambos cambiaron lo mismo, gana lo local.
// Sin base (primera conexión) se unen las dos versiones y, en conflicto, gana la nube.
// La nube devuelve los campos en otro orden: se comparan los datos, no el orden
const ordenado = v => Array.isArray(v) ? v.map(ordenado)
  : (v && typeof v === 'object') ? Object.keys(v).sort().reduce((o, k) => { if (v[k] !== undefined) o[k] = ordenado(v[k]); return o; }, {}) : v;
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b) || JSON.stringify(ordenado(a)) === JSON.stringify(ordenado(b));
const esObjeto = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const idDe = it => (esObjeto(it) ? (it.id ?? it.usuario ?? it.codigo ?? it.nombre ?? null) : null);
const conIds = arr => Array.isArray(arr) && arr.length > 0 && arr.every(it => idDe(it) !== null);

function mezclar(base, local, remoto) {
  const hayBase = base !== undefined;
  if (igual(local, remoto)) return local;
  if (hayBase && igual(local, base)) return remoto;   // solo cambió la nube
  if (hayBase && igual(remoto, base)) return local;   // solo cambió aquí

  // Listas de elementos con identificador (cajeros, productos, gastos...)
  if (Array.isArray(local) && Array.isArray(remoto) && (conIds(local) || local.length === 0) && (conIds(remoto) || remoto.length === 0)) {
    const mapa = arr => new Map((arr || []).map(it => [String(idDe(it)), it]));
    const B = hayBase && Array.isArray(base) && (conIds(base) || base.length === 0) ? mapa(base) : null;
    const L = mapa(local), R = mapa(remoto);
    const resultado = [];
    const decidir = (id) => {
      const b = B ? B.get(id) : undefined, l = L.get(id), r = R.get(id);
      if (l !== undefined && r !== undefined) return mezclar(b, l, r);
      if (l !== undefined) return (b !== undefined && igual(l, b)) ? undefined : l;  // borrado en la nube
      if (r !== undefined) return (b !== undefined && igual(r, b)) ? undefined : r;  // borrado aquí
      return undefined;
    };
    // Orden de la nube y luego lo nuevo de este equipo
    for (const id of R.keys()) { const v = decidir(id); if (v !== undefined) resultado.push(v); }
    for (const id of L.keys()) { if (!R.has(id)) { const v = decidir(id); if (v !== undefined) resultado.push(v); } }
    return resultado;
  }

  // Objetos (info, configuración de puntos...): campo por campo
  if (esObjeto(local) && esObjeto(remoto)) {
    const b = esObjeto(base) ? base : undefined;
    const resultado = {};
    for (const k of new Set([...Object.keys(remoto), ...Object.keys(local)])) {
      const bk = b ? b[k] : undefined;
      if (!(k in local)) { if (!(b && k in b && igual(remoto[k], bk))) resultado[k] = remoto[k]; continue; }
      if (!(k in remoto)) { if (!(b && k in b && igual(local[k], bk))) resultado[k] = local[k]; continue; }
      resultado[k] = mezclar(b ? bk : undefined, local[k], remoto[k]);
    }
    return resultado;
  }

  return hayBase ? local : remoto;
}

function crearSync({ dataDir, getDB, guardarLocal, onPedidoNuevo, onPedidoActualizado, onConfigActualizada, urlPorDefecto = '', log = console.log }) {
  const ARCHIVO_COLA = path.join(dataDir, 'sync-pendiente.json');
  const ARCHIVO_CONFIG = path.join(dataDir, 'config.json');
  const ARCHIVO_BASE = path.join(dataDir, 'sync-base.json');

  // Última versión de cada clave que este equipo y la nube tenían en común
  let bases = {};
  try {
    if (fs.existsSync(ARCHIVO_BASE)) bases = JSON.parse(fs.readFileSync(ARCHIVO_BASE, 'utf8')) || {};
  } catch (e) { log('⚠️ No se pudo leer sync-base.json:', e.message); }
  function guardarBases() {
    try { fs.writeFileSync(ARCHIVO_BASE, JSON.stringify(bases)); }
    catch (e) { log('⚠️ No se pudo guardar sync-base.json:', e.message); }
  }
  const copia = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // ---------- Estado persistente ----------
  let cola = { pedidos: [], config: [], ultimaSyncOk: null, primeraSyncHecha: false, columnasNoDisponibles: [] };
  try {
    if (fs.existsSync(ARCHIVO_COLA)) cola = { ...cola, ...JSON.parse(fs.readFileSync(ARCHIVO_COLA, 'utf8')) };
  } catch (e) { log('⚠️ No se pudo leer la cola de sincronización:', e.message); }

  // Columnas que faltaban en la nube: al arrancar se vuelven a probar, por si ya
  // se agregaron en Supabase. Los pedidos que usan esos datos se suben de nuevo;
  // si la columna sigue faltando, se detecta otra vez y se sube sin ella.
  const CAMPO_DE_COLUMNA = {
    nota_general: 'notaGeneral', editado: 'editado', pagos: 'pagos', motivo_cancelacion: 'motivoCancelacion',
    turno_id: 'turnoId', origen: 'origen', costo_envio: 'costoEnvio', descuento: 'descuento', subtotal: 'subtotal',
    metodo_pago: 'metodoPago', modalidad: 'modalidad', cliente: 'cliente', fecha: 'fecha', hora: 'hora'
  };
  const columnasPorRevisar = [...(cola.columnasNoDisponibles || [])];
  cola.columnasNoDisponibles = [];
  let pedidosColumnasMarcados = columnasPorRevisar.length === 0;

  let config = { supabaseUrl: '', supabaseKey: '' };
  try {
    if (fs.existsSync(ARCHIVO_CONFIG)) config = { ...config, ...JSON.parse(fs.readFileSync(ARCHIVO_CONFIG, 'utf8')) };
  } catch (e) { log('⚠️ No se pudo leer config.json:', e.message); }

  // Las variables de entorno tienen prioridad (útil en el servidor en la nube)
  // Si solo se definió la clave (como en la versión anterior), se usa la URL del proyecto de siempre
  const url = () => String(process.env.SUPABASE_URL || config.supabaseUrl || urlPorDefecto || '').trim().replace(/\/+$/, '');
  const key = () => String(process.env.SUPABASE_KEY || config.supabaseKey || '').trim();
  const configurado = () => Boolean(url() && key() && !key().includes('PEGA_AQUI'));

  const estado = { enLinea: false, sincronizando: false, ultimoError: '', ultimoIntento: null };
  let temporizador = null;
  let intervalo = null;
  let historialCompleto = false; // se descarga todo una vez cada vez que arranca el programa

  function guardarCola() {
    try { fs.writeFileSync(ARCHIVO_COLA, JSON.stringify(cola, null, 2)); }
    catch (e) { log('⚠️ No se pudo guardar la cola de sincronización:', e.message); }
  }

  // ---------- Marcar cambios ----------
  function programar(ms = ESPERA_TRAS_CAMBIO_MS) {
    if (!configurado()) return;
    clearTimeout(temporizador);
    temporizador = setTimeout(() => ciclo().catch(() => {}), ms);
  }

  function marcarPedido(id) {
    if (!id) return;
    if (!cola.pedidos.includes(id)) cola.pedidos.push(id);
    guardarCola();
    programar();
  }

  // Muchos pedidos de una vez (importaciones): una sola escritura de la cola
  function marcarPedidos(ids) {
    const ya = new Set(cola.pedidos);
    (ids || []).forEach(id => { if (id && !ya.has(id)) { cola.pedidos.push(id); ya.add(id); } });
    guardarCola();
    programar();
  }

  function marcarConfig(clave) {
    if (!CLAVES_CONFIG.includes(clave)) return;
    if (!cola.config.includes(clave)) cola.config.push(clave);
    guardarCola();
    programar();
  }

  // ---------- API REST de Supabase ----------
  async function llamar(metodo, ruta, cuerpo, preferencias) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const headers = {
        apikey: key(),
        Authorization: `Bearer ${key()}`,
        'Content-Type': 'application/json'
      };
      if (preferencias) headers.Prefer = preferencias;
      const res = await fetch(`${url()}/rest/v1/${ruta}`, {
        method: metodo,
        headers,
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: ctrl.signal
      });
      const texto = await res.text();
      let datos = null;
      try { datos = texto ? JSON.parse(texto) : null; } catch (e) { datos = texto; }
      if (!res.ok) {
        const err = new Error((datos && datos.message) || `HTTP ${res.status}`);
        err.codigo = datos && datos.code;
        err.http = res.status;
        throw err;
      }
      return datos;
    } catch (e) {
      if (e.name === 'AbortError') { const err = new Error('Tiempo de espera agotado (sin internet)'); err.red = true; throw err; }
      if (!e.http) e.red = true; // error de red: no hay internet
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  // ---------- Conversión pedido local <-> fila de la nube ----------
  function aFila(p) {
    const fila = {
      id: p.id,
      numero: p.numero,
      fecha: p.fecha,
      hora: p.hora,
      timestamp: p.timestamp,
      cliente: p.cliente || null,
      modalidad: p.modalidad,
      items: p.items || [],
      metodo_pago: p.metodoPago,
      subtotal: Number(p.subtotal) || 0,
      costo_envio: Number(p.costoEnvio) || 0,
      descuento: Number(p.descuento) || 0,
      total: Number(p.total) || 0,
      estado: p.estado,
      motivo_cancelacion: p.motivoCancelacion || '',
      turno_id: p.turnoId || null,
      origen: p.origen || 'Web/POS',
      nota_general: p.notaGeneral || '',
      editado: p.editado || null,
      pagos: Array.isArray(p.pagos) ? p.pagos : null
    };
    (cola.columnasNoDisponibles || []).forEach(c => delete fila[c]);
    return fila;
  }

  function desdeFila(f) {
    return {
      id: f.id,
      numero: f.numero,
      fecha: f.fecha,
      hora: f.hora,
      timestamp: Number(f.timestamp) || 0,
      cliente: f.cliente,
      modalidad: f.modalidad,
      items: f.items || [],
      metodoPago: f.metodo_pago,
      subtotal: Number(f.subtotal) || 0,
      costoEnvio: Number(f.costo_envio) || 0,
      descuento: Number(f.descuento) || 0,
      total: Number(f.total) || 0,
      estado: f.estado,
      motivoCancelacion: f.motivo_cancelacion || '',
      turnoId: f.turno_id || null,
      origen: f.origen,
      ...(f.nota_general ? { notaGeneral: f.nota_general } : {}),
      ...(f.editado ? { editado: f.editado } : {}),
      // Pago dividido: de la columna "pagos" o, si no existe, del texto del método de pago
      ...(Array.isArray(f.pagos) && f.pagos.length ? { pagos: f.pagos } : (Pagos.leerTexto(f.metodo_pago) ? { pagos: Pagos.leerTexto(f.metodo_pago) } : {}))
    };
  }

  // Si la tabla de la nube no tiene alguna columna nueva, se deja de enviar
  function columnaFaltante(err) {
    const msg = err.message || '';
    if (err.codigo !== 'PGRST204' && !/column/i.test(msg)) return null;
    // Ej: "Could not find the 'motivo_cancelacion' column of 'pedidos' in the schema cache"
    const m = msg.match(/'([a-z_]+)' column/i) || msg.match(/column "?([a-z_]+)"?/i);
    const col = m ? m[1] : COLUMNAS_OPCIONALES.find(c => msg.includes(c));
    return col && COLUMNAS_OPCIONALES.includes(col) && !cola.columnasNoDisponibles.includes(col) ? col : null;
  }

  // ---------- Pasos de la sincronización ----------
  async function subirConfig() {
    const DB = getDB();
    let basesCambiaron = false;
    for (const clave of [...cola.config]) {
      if (DB[clave] === undefined) { cola.config = cola.config.filter(c => c !== clave); continue; }
      const datos = copia(DB[clave]);
      await llamar('POST', 'configuracion?on_conflict=clave', [{
        clave, datos, updated_at: new Date().toISOString()
      }], 'resolution=merge-duplicates,return=minimal');
      bases[clave] = datos; // ahora la nube y este equipo tienen lo mismo
      basesCambiaron = true;
      // Si cambió de nuevo mientras se subía, queda pendiente para la próxima vuelta
      if (igual(DB[clave], datos)) cola.config = cola.config.filter(c => c !== clave);
      guardarCola();
    }
    if (basesCambiaron) guardarBases();
  }

  async function subirPedidos() {
    const DB = getDB();
    while (cola.pedidos.length > 0) {
      const lote = cola.pedidos.slice(0, 50);
      const filas = lote.map(id => DB.pedidos.find(p => p.id === id)).filter(Boolean).map(aFila);
      if (filas.length > 0) {
        try {
          await llamar('POST', 'pedidos?on_conflict=id', filas, 'resolution=merge-duplicates,return=minimal');
        } catch (err) {
          const col = columnaFaltante(err);
          if (col) {
            cola.columnasNoDisponibles.push(col);
            log(`ℹ️ La tabla "pedidos" de la nube no tiene la columna "${col}". Se sincroniza sin ella.`);
            guardarCola();
            continue; // reintentar el lote sin esa columna
          }
          throw err;
        }
      }
      cola.pedidos = cola.pedidos.filter(id => !lote.includes(id));
      guardarCola();
    }
  }

  async function bajarConfig() {
    const filas = await llamar('GET', 'configuracion?select=clave,datos,updated_at');
    if (!Array.isArray(filas)) return false;
    const DB = getDB();
    const cambiadas = [];
    filas.forEach(f => {
      if (!f || !CLAVES_CONFIG.includes(f.clave) || f.datos == null) return;
      const clave = f.clave;
      if (cola.config.includes(clave)) {
        // Hay cambios aquí sin subir. Si la nube también cambió desde la última vez,
        // se combinan los dos (no se pierden los cajeros ni productos creados en línea).
        if (bases[clave] !== undefined && igual(bases[clave], f.datos)) return; // la nube no cambió
        const combinado = mezclar(bases[clave], DB[clave], f.datos);
        bases[clave] = copia(f.datos);
        if (!igual(DB[clave], combinado)) { DB[clave] = combinado; cambiadas.push(clave); }
        if (igual(combinado, f.datos)) cola.config = cola.config.filter(c => c !== clave); // ya quedó igual a la nube
        return;
      }
      bases[clave] = copia(f.datos);
      if (!igual(DB[clave], f.datos)) {
        DB[clave] = f.datos;
        cambiadas.push(clave);
      }
    });
    guardarBases();
    guardarCola();
    if (cambiadas.length) {
      log(`☁️ Cambios recibidos de la nube: ${cambiadas.join(', ')}`);
      onConfigActualizada && onConfigActualizada(cambiadas);
    }
    return cambiadas.length > 0;
  }

  async function bajarPedidos(completo) {
    let filas = [];
    if (completo) {
      // Todo el historial, por páginas de 1000 (al arrancar el programa).
      // En servidores como Render el disco se borra al reiniciar: así se recupera todo.
      for (let offset = 0; ; offset += 1000) {
        const pagina = await llamar('GET', `pedidos?select=*&order=timestamp.desc&limit=1000&offset=${offset}`);
        if (!Array.isArray(pagina)) break;
        filas = filas.concat(pagina);
        if (pagina.length < 1000) break;
      }
    } else {
      // Después, solo los últimos 3 días (suficiente para turnos y cocina)
      const desde = Date.now() - 3 * 24 * 60 * 60 * 1000;
      filas = await llamar('GET', `pedidos?select=*&timestamp=gte.${desde}&order=timestamp.desc&limit=1000`);
      if (!Array.isArray(filas)) return false;
    }
    const DB = getDB();
    let cambio = false;

    filas.forEach(f => {
      if (!f || !f.id) return;
      const remoto = desdeFila(f);
      const local = DB.pedidos.find(p => p.id === remoto.id);
      if (!local) {
        DB.pedidos.push(remoto);
        cambio = true;
        onPedidoNuevo && onPedidoNuevo(remoto);
      } else if (!cola.pedidos.includes(remoto.id)) {
        // Sin cambios locales pendientes: se toma lo de la nube
        const campos = ['estado', 'motivoCancelacion', 'modalidad', 'cliente', 'items', 'metodoPago', 'subtotal', 'descuento', 'total', 'notaGeneral', 'editado', 'pagos'];
        // Dejó de estar dividido en otro equipo: aquí también se quitan las partes
        const yaNoDividido = remoto.metodoPago !== undefined && !remoto.pagos && Array.isArray(local.pagos);
        const distinto = yaNoDividido || campos.some(c => remoto[c] !== undefined && !igual(local[c], remoto[c]));
        if (distinto) {
          campos.forEach(c => { if (remoto[c] !== undefined) local[c] = remoto[c]; });
          if (yaNoDividido) delete local.pagos;
          cambio = true;
          onPedidoActualizado && onPedidoActualizado(local);
        }
      }
    });

    if (cambio) {
      DB.pedidos.sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
      // Evitar números de pedido repetidos con los que llegaron de la nube
      // Los pedidos traídos de Nextar (#NX...) tienen su propia numeración y no cuentan
      const maxNumero = DB.pedidos.reduce((m, p) => (p.origen === 'Nextar' || /^#NX/.test(String(p.numero || ''))) ? m : Math.max(m, parseInt(String(p.numero || '').replace(/\D/g, '')) || 0), 0);
      DB.contadorPedido = Math.max(Number(DB.contadorPedido) || 0, maxNumero);
    }
    return cambio;
  }

  // ---------- Ciclo completo ----------
  async function ciclo() {
    if (!configurado() || estado.sincronizando) return;
    estado.sincronizando = true;
    estado.ultimoIntento = new Date().toISOString();
    try {
      let cambioLocal = false;

      // 1. Primero se baja la configuración de la nube y se combina con los
      //    cambios de aquí; luego se sube el resultado. Así lo hecho en línea
      //    (cajeros, productos...) no se pierde al subir los cambios de este equipo.
      cambioLocal = (await bajarConfig()) || cambioLocal;
      if (cambioLocal) guardarLocal();

      if (!cola.primeraSyncHecha) {
        // Primera conexión: se suben todos los pedidos locales (la unión de ambos, sin borrar nada)
        getDB().pedidos.forEach(p => { if (!cola.pedidos.includes(p.id)) cola.pedidos.push(p.id); });
        cola.primeraSyncHecha = true;
        guardarCola();
      }

      if (!pedidosColumnasMarcados) {
        const campos = columnasPorRevisar.map(c => CAMPO_DE_COLUMNA[c]).filter(Boolean);
        getDB().pedidos.forEach(p => {
          if (p && p.id && campos.some(c => p[c] !== undefined && p[c] !== null && p[c] !== '') && !cola.pedidos.includes(p.id)) cola.pedidos.push(p.id);
        });
        pedidosColumnasMarcados = true;
        guardarCola();
      }

      await subirConfig();
      await subirPedidos();
      cambioLocal = (await bajarPedidos(!historialCompleto)) || cambioLocal;
      historialCompleto = true;
      if (cambioLocal) guardarLocal();

      if (!estado.enLinea) log('✓ Conectado a la nube. Datos sincronizados.');
      estado.enLinea = true;
      estado.ultimoError = '';
      cola.ultimaSyncOk = new Date().toISOString();
      guardarCola();
    } catch (err) {
      if (estado.enLinea || !estado.ultimoError) log('⚠️ Sincronización pendiente:', err.message);
      estado.enLinea = false;
      estado.ultimoError = err.red ? 'Sin conexión a internet' : err.message;
    } finally {
      estado.sincronizando = false;
    }
  }

  function iniciar() {
    clearInterval(intervalo);
    intervalo = setInterval(() => ciclo().catch(() => {}), INTERVALO_MS);
    programar(500);
  }

  function obtenerEstado() {
    return {
      configurado: configurado(),
      configuradoPorEntorno: Boolean(process.env.SUPABASE_KEY),
      url: url(),
      enLinea: estado.enLinea,
      sincronizando: estado.sincronizando,
      pendientes: cola.pedidos.length + cola.config.length,
      pedidosPendientes: cola.pedidos.length,
      configPendiente: cola.config.length,
      ultimaSyncOk: cola.ultimaSyncOk,
      ultimoIntento: estado.ultimoIntento,
      ultimoError: estado.ultimoError,
      columnasNoDisponibles: cola.columnasNoDisponibles,
      // Ya se descargó el historial de la nube (o no hay nube): los dispositivos
      // pueden comparar sus copias con el servidor sin pisar datos más nuevos
      historialListo: !configurado() || historialCompleto
    };
  }

  async function configurar({ supabaseUrl, supabaseKey }) {
    const nuevaUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
    const nuevaKey = String(supabaseKey || '').trim();
    const cambioProyecto = nuevaUrl !== config.supabaseUrl;
    config = { ...config, supabaseUrl: nuevaUrl, supabaseKey: nuevaKey || config.supabaseKey };
    fs.writeFileSync(ARCHIVO_CONFIG, JSON.stringify(config, null, 2));
    if (cambioProyecto) { cola.primeraSyncHecha = false; cola.columnasNoDisponibles = []; guardarCola(); }
    estado.enLinea = false;
    estado.ultimoError = '';
    await ciclo();
    return obtenerEstado();
  }

  // Después de restaurar una copia completa: todo queda pendiente de subir
  function marcarTodo() {
    CLAVES_CONFIG.forEach(c => { if (!cola.config.includes(c)) cola.config.push(c); });
    (getDB().pedidos || []).forEach(p => { if (p && p.id && !cola.pedidos.includes(p.id)) cola.pedidos.push(p.id); });
    guardarCola();
    programar();
  }

  return { marcarPedido, marcarPedidos, marcarConfig, marcarTodo, iniciar, ciclo, obtenerEstado, configurar, configurado };
}

module.exports = crearSync;
module.exports.mezclar = mezclar;
