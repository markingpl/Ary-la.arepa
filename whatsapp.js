// whatsapp.js - Conexión del bot con WhatsApp (API oficial de Meta, modo "coexistencia")
//
// Con coexistencia el mismo número sigue funcionando en la app WhatsApp Business
// del celular: el bot contesta por la API y el equipo puede ver y responder los
// chats desde el celular. Cuando alguien del equipo escribe desde el celular, el
// bot se calla en ese chat por un tiempo (pausaMinutos) para no pisarse.
//
// Variables de entorno (en Render > Environment):
//   WHATSAPP_TOKEN            Token de acceso permanente (usuario del sistema de Meta)
//   WHATSAPP_PHONE_NUMBER_ID  Identificador del número (no es el número de teléfono)
//   WHATSAPP_VERIFY_TOKEN     Una palabra secreta inventada por ustedes, para el webhook
//   WHATSAPP_APP_SECRET       Clave secreta de la app de Meta (comprueba que los mensajes vienen de Meta)
//   WHATSAPP_APP_ID           Identificador de la app de Meta (para la página de conexión)
//   WHATSAPP_CONFIG_ID        Identificador de la configuración de "Inicio de sesión para empresas"
//                             con Embedded Signup (para la página de conexión)
//   WHATSAPP_API_VERSION      Opcional, versión de la API de Meta (por defecto v27.0)

const crypto = require('crypto');

const MAX_TEXTO = 4000;          // WhatsApp acepta hasta 4096 caracteres por mensaje
const MAX_REGISTRO = 40;         // eventos recientes que se muestran en el admin
const MAX_IDS_VISTOS = 1000;     // para no responder dos veces el mismo mensaje (Meta reintenta)
const ANTIGUEDAD_MAX_S = 6 * 60 * 60; // mensajes de hace más de 6 horas no se contestan

function crearWhatsapp({ bot, getConfig, guardarConfig, verificarPin = () => false, log = console.log }) {
  const env = k => String(process.env[k] || '').trim();
  const configurado = () => Boolean(env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID') && env('WHATSAPP_VERIFY_TOKEN'));
  const apiBase = () => (env('WHATSAPP_API_URL') || 'https://graph.facebook.com').replace(/\/+$/, '');
  const version = () => env('WHATSAPP_API_VERSION') || 'v27.0';

  // Llamada genérica a la API de Meta
  async function graph(metodo, ruta, { token, query, body } = {}) {
    const url = new URL(`${apiBase()}/${version()}/${ruta.replace(/^\/+/, '')}`);
    Object.entries(query || {}).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url, {
      method: metodo,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const datos = await res.json().catch(() => ({}));
    if (!res.ok || datos.error) throw new Error((datos.error && (datos.error.error_user_msg || datos.error.message)) || `HTTP ${res.status}`);
    return datos;
  }

  // ---------- Conectar el número con coexistencia (después del registro de Meta) ----------
  // Pasos de Meta: cambiar el código por un token, suscribir la app a los webhooks de la
  // cuenta, NO registrar el número (ya está en la app) y sincronizar contactos e historial
  // dentro de las 24 horas siguientes.
  async function completarConexion({ code, wabaId }) {
    const pasos = [];
    const paso = async (nombre, fn, opcional = false) => {
      try { const r = await fn(); pasos.push({ nombre, ok: true }); return r; }
      catch (e) { pasos.push({ nombre, ok: false, error: e.message }); if (!opcional) throw Object.assign(e, { pasos }); return null; }
    };

    const { access_token: token } = await paso('Obtener el token de acceso', () =>
      graph('GET', 'oauth/access_token', { query: { client_id: env('WHATSAPP_APP_ID'), client_secret: env('WHATSAPP_APP_SECRET'), code } }));

    await paso('Suscribir la app a los mensajes del número', () => graph('POST', `${wabaId}/subscribed_apps`, { token }));

    const lista = await paso('Buscar el número conectado', () =>
      graph('GET', `${wabaId}/phone_numbers`, { token, query: { fields: 'id,display_phone_number,verified_name' } }));
    const numero = (lista.data || [])[0];
    if (!numero) throw Object.assign(new Error('La cuenta no tiene números conectados'), { pasos });

    const info = await paso('Comprobar la coexistencia', () =>
      graph('GET', numero.id, { token, query: { fields: 'is_on_biz_app,platform_type' } }), true);

    // Solo se pueden pedir una vez por conexión: si fallan, se puede reintentar desde el admin
    await paso('Sincronizar contactos de la app', () =>
      graph('POST', `${numero.id}/smb_app_data`, { token, body: { messaging_product: 'whatsapp', sync_type: 'smb_app_state_sync' } }), true);
    await paso('Sincronizar historial de chats', () =>
      graph('POST', `${numero.id}/smb_app_data`, { token, body: { messaging_product: 'whatsapp', sync_type: 'history' } }), true);

    log(`✓ WhatsApp conectado con coexistencia: ${numero.display_phone_number} (${numero.id}).`);
    return {
      token,
      phoneNumberId: numero.id,
      telefono: numero.display_phone_number,
      nombre: numero.verified_name,
      wabaId,
      coexistencia: info ? Boolean(info.is_on_biz_app) : null,
      plataforma: info ? info.platform_type : null,
      pasos
    };
  }

  const config = () => ({ activo: true, pausaMinutos: 60, ...(getConfig() || {}) });

  const pausas = new Map();      // celular -> { hasta, motivo }
  const idsVistos = new Set();
  const idsEnviados = new Set(); // mensajes que mandó el bot (para no tomarlos como del equipo)
  const registro = [];
  const estado = { ultimoMensaje: null, ultimoError: '', mensajesRecibidos: 0, mensajesEnviados: 0 };

  function anotar(tipo, celular, texto) {
    registro.unshift({ fecha: new Date().toISOString(), tipo, celular, texto: String(texto || '').slice(0, 160) });
    registro.length = Math.min(registro.length, MAX_REGISTRO);
  }

  function recordarId(conjunto, id) {
    if (!id) return;
    conjunto.add(id);
    if (conjunto.size > MAX_IDS_VISTOS) conjunto.delete(conjunto.values().next().value);
  }

  // ---------- Pausas por chat ----------
  function pausar(celular, motivo, minutos = config().pausaMinutos) {
    pausas.set(celular, { hasta: Date.now() + Math.max(1, Number(minutos) || 60) * 60 * 1000, motivo });
  }

  function enPausa(celular) {
    const p = pausas.get(celular);
    if (!p) return false;
    if (Date.now() > p.hasta) { pausas.delete(celular); return false; }
    return true;
  }

  function reanudar(celular) { return pausas.delete(String(celular || '')); }

  // ---------- Seguridad: firma de Meta ----------
  function firmaValida(req) {
    const secreto = env('WHATSAPP_APP_SECRET');
    if (!secreto) return true; // sin clave configurada no se puede comprobar (se avisa en el admin)
    const firma = String(req.get('x-hub-signature-256') || '');
    if (!req.rawBody || !firma.startsWith('sha256=')) return false;
    const esperada = 'sha256=' + crypto.createHmac('sha256', secreto).update(req.rawBody).digest('hex');
    const a = Buffer.from(firma), b = Buffer.from(esperada);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  // ---------- Enviar mensajes ----------
  async function enviarTexto(celular, texto) {
    const partes = [];
    let resto = String(texto || '');
    while (resto.length > MAX_TEXTO) {
      const corte = resto.lastIndexOf('\n', MAX_TEXTO) > 0 ? resto.lastIndexOf('\n', MAX_TEXTO) : MAX_TEXTO;
      partes.push(resto.slice(0, corte));
      resto = resto.slice(corte).trimStart();
    }
    if (resto) partes.push(resto);

    for (const parte of partes) {
      const res = await fetch(`${apiBase()}/${version()}/${env('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: celular, type: 'text', text: { body: parte, preview_url: false } })
      });
      const datos = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (datos.error && datos.error.message) || `HTTP ${res.status}`;
        throw new Error(msg);
      }
      recordarId(idsEnviados, datos.messages && datos.messages[0] && datos.messages[0].id);
      estado.mensajesEnviados++;
    }
    anotar('bot', celular, texto);
  }

  // ---------- Convertir el mensaje de WhatsApp en texto para el bot ----------
  function textoDelMensaje(m) {
    switch (m.type) {
      case 'text': return { texto: m.text && m.text.body };
      case 'button': return { texto: m.button && (m.button.text || m.button.payload) };
      case 'interactive': {
        const i = m.interactive || {};
        const r = i.button_reply || i.list_reply || {};
        return { texto: r.title || r.id };
      }
      case 'location': {
        const l = m.location || {};
        const lugar = [l.name, l.address].filter(Boolean).join(', ');
        return { texto: `${lugar || 'Ubicación compartida'} (mapa: https://maps.google.com/?q=${l.latitude},${l.longitude})` };
      }
      case 'image':
      case 'document':
        // Normalmente es el comprobante de Nequi: lo revisa una persona
        return { respuestaFija: '✅ Recibimos tu archivo. Una persona del equipo lo revisa en un momento.', avisarEquipo: true };
      case 'audio':
        return { respuestaFija: '🎧 Todavía no puedo escuchar audios. ¿Me lo escribes, por favor? Escribe *menú* para ver las arepas o *asesor* para hablar con una persona.' };
      default:
        return { respuestaFija: 'No pude leer ese mensaje 😅. Escribe *menú* para ver las arepas o *asesor* para hablar con una persona.' };
    }
  }

  async function atenderMensaje(m) {
    const celular = String(m.from || '');
    if (!celular || idsVistos.has(m.id)) return;
    recordarId(idsVistos, m.id);
    estado.mensajesRecibidos++;
    estado.ultimoMensaje = new Date().toISOString();

    const { texto, respuestaFija, avisarEquipo } = textoDelMensaje(m);
    anotar('cliente', celular, texto || `[${m.type}]`);

    if (!config().activo) return;
    if (enPausa(celular)) { anotar('pausado', celular, 'El bot no responde: el equipo atiende este chat'); return; }
    const edad = Date.now() / 1000 - Number(m.timestamp || 0);
    if (m.timestamp && edad > ANTIGUEDAD_MAX_S) return;

    let respuesta = respuestaFija;
    if (!respuesta) {
      try { respuesta = bot.responder(celular, texto || ''); }
      catch (e) {
        log('⚠️ Error en el bot de WhatsApp:', e.message);
        respuesta = 'Uy, tuve un problema procesando tu mensaje 😅. Intenta de nuevo o escribe *asesor*.';
      }
      // El cliente pidió hablar con una persona: el bot se calla en este chat
      if (bot.quiereAsesor && bot.quiereAsesor(texto)) pausar(celular, 'El cliente pidió un asesor');
    }
    if (avisarEquipo) pausar(celular, 'Envió un archivo (posible comprobante)');
    if (respuesta) await enviarTexto(celular, respuesta);
  }

  // Mensajes que el equipo escribió desde la app WhatsApp Business del celular
  function atenderEco(e) {
    if (!e || idsEnviados.has(e.id)) return;
    const celular = String(e.to || '');
    if (!celular) return;
    pausar(celular, 'Respondieron desde el celular');
    anotar('equipo', celular, (e.text && e.text.body) || `[${e.type || 'mensaje'}]`);
  }

  async function procesar(cuerpo) {
    for (const entrada of (cuerpo && cuerpo.entry) || []) {
      for (const cambio of entrada.changes || []) {
        const v = cambio.value || {};
        if (cambio.field === 'messages') {
          for (const m of v.messages || []) {
            try { await atenderMensaje(m); }
            catch (e) {
              estado.ultimoError = e.message;
              anotar('error', m.from, e.message);
              log('⚠️ WhatsApp: no se pudo responder:', e.message);
            }
          }
          (v.statuses || []).forEach(s => {
            if (s.status === 'failed') {
              const err = (s.errors && s.errors[0] && (s.errors[0].message || s.errors[0].title)) || 'Mensaje no entregado';
              estado.ultimoError = err;
              anotar('error', s.recipient_id, err);
            }
          });
        } else if (cambio.field === 'smb_message_echoes') {
          (v.message_echoes || []).forEach(atenderEco);
        }
      }
    }
  }

  // ---------- Rutas ----------
  function registrarRutas(app) {
    // Datos públicos para abrir el registro de Meta en /whatsapp-conectar.html
    app.get('/api/whatsapp/conectar/config', (req, res) => {
      res.json({
        appId: env('WHATSAPP_APP_ID'),
        configId: env('WHATSAPP_CONFIG_ID'),
        version: version(),
        listo: Boolean(env('WHATSAPP_APP_ID') && env('WHATSAPP_CONFIG_ID') && env('WHATSAPP_APP_SECRET')),
        falta: ['WHATSAPP_APP_ID', 'WHATSAPP_CONFIG_ID', 'WHATSAPP_APP_SECRET'].filter(k => !env(k))
      });
    });

    // Termina la conexión. Pide el PIN del admin porque devuelve el token.
    app.post('/api/whatsapp/conectar', async (req, res) => {
      const { pin, code, wabaId } = req.body || {};
      if (!verificarPin(pin)) return res.status(401).json({ ok: false, error: 'PIN de administrador incorrecto' });
      if (!code || !wabaId) return res.status(400).json({ ok: false, error: 'Faltan datos del registro de Meta (code y waba_id)' });
      if (!env('WHATSAPP_APP_ID') || !env('WHATSAPP_APP_SECRET')) return res.status(400).json({ ok: false, error: 'Faltan WHATSAPP_APP_ID o WHATSAPP_APP_SECRET en el servidor' });
      try {
        res.json({ ok: true, ...(await completarConexion({ code, wabaId: String(wabaId) })) });
      } catch (e) {
        log('⚠️ WhatsApp: no se pudo completar la conexión:', e.message);
        res.status(500).json({ ok: false, error: e.message, pasos: e.pasos || [] });
      }
    });

    // Meta comprueba el webhook una vez al configurarlo
    app.get('/webhook/whatsapp', (req, res) => {
      const ok = req.query['hub.mode'] === 'subscribe' && env('WHATSAPP_VERIFY_TOKEN') &&
        req.query['hub.verify_token'] === env('WHATSAPP_VERIFY_TOKEN');
      if (ok) { log('✓ Webhook de WhatsApp verificado por Meta.'); return res.status(200).send(String(req.query['hub.challenge'] || '')); }
      res.sendStatus(403);
    });

    // Mensajes entrantes: se responde 200 de inmediato y se procesa después
    app.post('/webhook/whatsapp', (req, res) => {
      if (!firmaValida(req)) { anotar('error', '', 'Llegó un mensaje con firma inválida (no venía de Meta)'); return res.sendStatus(401); }
      res.sendStatus(200);
      if (!configurado()) return;
      procesar(req.body).catch(e => log('⚠️ WhatsApp:', e.message));
    });

    app.get('/api/whatsapp/estado', (req, res) => {
      const ahora = Date.now();
      res.json({
        configurado: configurado(),
        falta: ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_VERIFY_TOKEN'].filter(k => !env(k)),
        firmaVerificada: Boolean(env('WHATSAPP_APP_SECRET')),
        ...config(),
        ...estado,
        pausas: [...pausas.entries()]
          .filter(([, p]) => p.hasta > ahora)
          .map(([celular, p]) => ({ celular, motivo: p.motivo, minutosRestantes: Math.ceil((p.hasta - ahora) / 60000) })),
        registro
      });
    });

    app.post('/api/whatsapp/config', (req, res) => {
      const { activo, pausaMinutos } = req.body || {};
      const nueva = { ...config() };
      if (typeof activo === 'boolean') nueva.activo = activo;
      if (pausaMinutos !== undefined) nueva.pausaMinutos = Math.min(24 * 60, Math.max(5, Number(pausaMinutos) || 60));
      guardarConfig(nueva);
      res.json({ ok: true, ...nueva });
    });

    app.post('/api/whatsapp/reanudar', (req, res) => {
      res.json({ ok: reanudar((req.body || {}).celular) });
    });
  }

  return { registrarRutas, procesar, configurado, pausar, reanudar, enPausa };
}

module.exports = crearWhatsapp;
