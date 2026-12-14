// respaldo.js - Protección extra de los pedidos
//
// 1. Cada pantalla abierta (POS, cocina, domicilios, admin) guarda en el navegador
//    una copia de los pedidos de los últimos días.
// 2. Si el servidor perdió pedidos (ej. Render se reinició y la nube falló), esta
//    pantalla se los devuelve sola. Nunca se borra nada: solo se agregan los que faltan.
// 3. Muestra un aviso rojo si los pedidos no se están respaldando en la nube.
(function () {
  const CLAVE = 'ary_respaldo_pedidos';
  const DIAS = 30;                  // días de pedidos que se guardan en el dispositivo
  const REVISAR_MS = 2 * 60 * 1000; // comparar con el servidor cada 2 minutos
  const ESTADO_MS = 60 * 1000;      // revisar la nube cada minuto

  const limite = () => Date.now() - DIAS * 24 * 60 * 60 * 1000;

  function leer() {
    try { return JSON.parse(localStorage.getItem(CLAVE)) || {}; } catch (e) { return {}; }
  }

  function escribir(mapa) {
    const min = limite();
    Object.keys(mapa).forEach(id => { if ((Number(mapa[id].timestamp) || 0) < min) delete mapa[id]; });
    try { localStorage.setItem(CLAVE, JSON.stringify(mapa)); }
    catch (e) {
      // Sin espacio: se quedan los más recientes
      const ids = Object.keys(mapa).sort((a, b) => (mapa[b].timestamp || 0) - (mapa[a].timestamp || 0));
      ids.slice(Math.floor(ids.length / 2)).forEach(id => delete mapa[id]);
      try { localStorage.setItem(CLAVE, JSON.stringify(mapa)); } catch (e2) {}
    }
  }

  function guardar(pedidos) {
    const mapa = leer();
    (pedidos || []).forEach(p => { if (p && p.id && p.numero) mapa[p.id] = p; });
    escribir(mapa);
  }

  async function estadoNube() {
    try { return await fetch('/api/sync/estado').then(r => r.json()); } catch (e) { return null; }
  }

  // Copia inicial: los pedidos de los últimos 2 días (los nuevos llegan por el socket)
  async function llenarCopia() {
    try {
      const recientes = await fetch(`/api/pedidos?desde=${Date.now() - 2 * 24 * 60 * 60 * 1000}`).then(r => r.json());
      if (Array.isArray(recientes)) guardar(recientes);
    } catch (e) {}
  }

  // Compara la copia del dispositivo con el servidor y le devuelve lo que le falte.
  // Solo se piden los identificadores: bajar todos los pedidos pesa mucho en un equipo lento.
  let revisando = false;
  async function revisar() {
    if (revisando) return;
    revisando = true;
    try {
      const estado = await estadoNube();
      pintarAviso(estado);

      // Esperar a que el servidor termine de bajar el historial de la nube,
      // para no devolverle una versión vieja de un pedido que sí estaba allá
      if (!estado || !estado.historialListo) return;
      const ids = await fetch(`/api/pedidos?historico=1&soloIds=1&desde=${limite()}`).then(r => r.json());
      if (!Array.isArray(ids)) return;
      const enServidor = new Set(ids);
      const faltantes = Object.values(leer()).filter(p => !enServidor.has(p.id));
      if (!faltantes.length) return;

      const r = await fetch('/api/admin/importar-pedidos', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pedidos: faltantes })
      }).then(r => r.json());
      if (r && r.ok && r.agregados) {
        console.warn(`Respaldo: el servidor no tenía ${r.agregados} pedidos; se recuperaron desde este dispositivo.`);
        mostrarAviso(`✓ Se recuperaron ${r.agregados} pedidos que el servidor había perdido (guardados en este dispositivo).`, 'ok');
        setTimeout(() => pintarAviso(estado), 15000);
      }
    } catch (e) {
      // Sin conexión con el servidor: se intenta en la próxima vuelta
    } finally {
      revisando = false;
    }
  }

  // ---------- Aviso en pantalla ----------
  function mostrarAviso(texto, tipo) {
    let el = document.getElementById('aviso-respaldo');
    if (!texto) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'aviso-respaldo';
      el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:10px 16px;font:bold 13px system-ui,sans-serif;text-align:center;color:#fff;box-shadow:0 -4px 12px rgba(0,0,0,.4)';
      document.body.appendChild(el);
    }
    el.style.background = tipo === 'ok' ? '#15803d' : '#b91c1c';
    el.textContent = texto;
  }

  function pintarAviso(e) {
    if (!e) return mostrarAviso('');
    if (e.nubeObligatoria && !e.configurado) {
      return mostrarAviso('⚠️ La nube (Supabase) no está configurada en el servidor: los pedidos se pueden perder si se reinicia.');
    }
    if (e.configurado && !e.enLinea && e.ultimoIntento) {
      const n = e.pedidosPendientes || 0;
      return mostrarAviso(`⚠️ Los pedidos no se están guardando en la nube (${e.ultimoError || 'sin conexión'}).` +
        (n ? ` ${n} pedido(s) esperando respaldo.` : '') + ' Esta pantalla guarda una copia mientras tanto.');
    }
    mostrarAviso('');
  }

  // ---------- Descargar la copia del dispositivo (para Admin > Backup) ----------
  window.descargarRespaldoDispositivo = function () {
    const pedidos = Object.values(leer()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    if (!pedidos.length) return alert('Este dispositivo no tiene pedidos guardados.');
    const blob = new Blob([JSON.stringify({ pedidos }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Respaldo_Dispositivo_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  // ---------- Arranque ----------
  function iniciar() {
    if (typeof io === 'function') {
      const s = io();
      s.on('pedido-creado', p => guardar([p]));
      s.on('estado-actualizado', ({ pedido }) => { if (pedido) guardar([pedido]); });
      s.on('connect', () => setTimeout(revisar, 3000)); // tras un reinicio del servidor
    }
    setTimeout(() => llenarCopia().then(revisar), 2000);
    setInterval(revisar, REVISAR_MS);
    setInterval(async () => pintarAviso(await estadoNube()), ESTADO_MS);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
