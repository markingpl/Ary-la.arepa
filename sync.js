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
  'historialTurnos'
];

const COLUMNAS_OPCIONALES = ['nota_general', 'editado', 'pagos'];

function crearSync({ dataDir, getDB, guardarLocal, onPedidoNuevo, onPedidoActualizado, urlPorDefecto = '', log = console.log }) {
  const ARCHIVO_COLA = path.join(dataDir, 'sync-pendiente.json');
  const ARCHIVO_CONFIG = path.join(dataDir, 'config.json');

  // ---------- Estado persistente ----------
  let cola = { pedidos: [], config: [], ultimaSyncOk: null, primeraSyncHecha: false, columnasNoDisponibles: [] };
  try {
    if (fs.existsSync(ARCHIVO_COLA)) cola = { ...cola, ...JSON.parse(fs.readFileSync(ARCHIVO_COLA, 'utf8')) };
  } catch (e) { log('⚠️ No se pudo leer la cola de sincronización:', e.message); }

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
    if (err.codigo !== 'PGRST204' && !/column/i.test(err.message || '')) return null;
    return COLUMNAS_OPCIONALES.find(c => (err.message || '').includes(c) && !cola.columnasNoDisponibles.includes(c)) || null;
  }

  // ---------- Pasos de la sincronización ----------
  async function subirConfig() {
    const DB = getDB();
    for (const clave of [...cola.config]) {
      if (DB[clave] === undefined) { cola.config = cola.config.filter(c => c !== clave); continue; }
      await llamar('POST', 'configuracion?on_conflict=clave', [{
        clave, datos: DB[clave], updated_at: new Date().toISOString()
      }], 'resolution=merge-duplicates,return=minimal');
      cola.config = cola.config.filter(c => c !== clave);
      guardarCola();
    }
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
    let cambio = false;
    filas.forEach(f => {
      if (!f || !CLAVES_CONFIG.includes(f.clave) || f.datos == null) return;
      if (cola.config.includes(f.clave)) return; // hay cambios locales sin subir: gana lo local
      if (JSON.stringify(DB[f.clave]) !== JSON.stringify(f.datos)) {
        DB[f.clave] = f.datos;
        cambio = true;
      }
    });
    return cambio;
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
        const campos = ['estado', 'motivoCancelacion', 'items', 'metodoPago', 'subtotal', 'descuento', 'total', 'notaGeneral', 'editado', 'pagos'];
        const distinto = campos.some(c => remoto[c] !== undefined && JSON.stringify(local[c]) !== JSON.stringify(remoto[c]));
        if (distinto) {
          campos.forEach(c => { if (remoto[c] !== undefined) local[c] = remoto[c]; });
          cambio = true;
          onPedidoActualizado && onPedidoActualizado(local);
        }
      }
    });

    if (cambio) {
      DB.pedidos.sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
      // Evitar números de pedido repetidos con los que llegaron de la nube
      const maxNumero = DB.pedidos.reduce((m, p) => Math.max(m, parseInt(String(p.numero || '').replace(/\D/g, '')) || 0), 0);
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

      if (!cola.primeraSyncHecha) {
        // Primera conexión: se descarga la configuración de la nube y se suben
        // todos los pedidos locales (la unión de ambos, sin borrar nada).
        cambioLocal = (await bajarConfig()) || cambioLocal;
        getDB().pedidos.forEach(p => { if (!cola.pedidos.includes(p.id)) cola.pedidos.push(p.id); });
        cola.primeraSyncHecha = true;
        guardarCola();
      }

      await subirConfig();
      await subirPedidos();
      cambioLocal = (await bajarConfig()) || cambioLocal;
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

  return { marcarPedido, marcarConfig, iniciar, ciclo, obtenerEstado, configurar, configurado };
}

module.exports = crearSync;
