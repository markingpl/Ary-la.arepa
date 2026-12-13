// main.js - Proceso principal de Electron (programa de escritorio)
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const { iniciarActualizador } = require('./actualizador');
const path = require('path');
const http = require('http');

const fs = require('fs');

// Se usa 127.0.0.1 (no "localhost"): en algunos Windows "localhost" apunta a IPv6
// y el servidor escucha en IPv4, y entonces el programa creía que no había arrancado.
let PUERTO = null;
let BASE = '';

// Evitar abrir el programa dos veces (el segundo intento enfoca la ventana abierta)
const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  // En la app instalada, guardar data.json en la carpeta de datos del usuario
  // (la carpeta del programa es de solo lectura y los datos se perderían).
  // Ruta habitual: C:\Users\<usuario>\AppData\Roaming\Ary la arepa
  if (app.isPackaged && !process.env.ARY_DATA_DIR) {
    process.env.ARY_DATA_DIR = app.getPath('userData');
  }

  // Registro de arranque para diagnosticar problemas: <carpeta de datos>\arranque.log
  const archivoLog = path.join(process.env.ARY_DATA_DIR || app.getPath('userData'), 'arranque.log');
  function registrar(...partes) {
    const linea = `[${new Date().toLocaleString('es-CO')}] ${partes.join(' ')}\n`;
    try { fs.mkdirSync(path.dirname(archivoLog), { recursive: true }); fs.appendFileSync(archivoLog, linea); } catch (e) {}
  }
  for (const tipo of ['log', 'warn', 'error']) {
    const original = console[tipo].bind(console);
    console[tipo] = (...a) => { original(...a); registrar(tipo.toUpperCase(), ...a.map(x => (x instanceof Error ? x.stack : String(x)))); };
  }
  registrar('---- Iniciando Ary la arepa', app.getVersion(), '----');

  // Levanta el servidor local (POS, cocina, admin, menú web y sincronización)
  let iniciado;
  try {
    iniciado = require('./server.js').iniciado;
  } catch (e) {
    console.error('Error al cargar el servidor:', e);
    iniciado = Promise.reject(e);
  }
  iniciado.catch(() => {});

  let mainWindow = null;
  let actualizador = null;

  // Espera a que el servidor local responda antes de abrir la pantalla
  function esperarServidor(intentos = 120) {
    return new Promise((resolve, reject) => {
      const probar = (n) => {
        http.get(`${BASE}/api/estado-horarios`, res => { res.resume(); resolve(); })
          .on('error', () => (n <= 0 ? reject(new Error('El servidor local no arrancó')) : setTimeout(() => probar(n - 1), 250)));
      };
      probar(intentos);
    });
  }

  function abrir(pagina) {
    if (mainWindow) mainWindow.loadURL(`${BASE}/${pagina}`);
  }

  function crearMenu() {
    const plantilla = [
      {
        label: 'Pantallas',
        submenu: [
          { label: 'Caja POS', accelerator: 'CmdOrCtrl+1', click: () => abrir('pos.html') },
          { label: 'Administración', accelerator: 'CmdOrCtrl+2', click: () => abrir('admin.html') },
          { label: 'Cocina', accelerator: 'CmdOrCtrl+3', click: () => abrir('cocina.html') },
          { label: 'Domicilios', accelerator: 'CmdOrCtrl+4', click: () => abrir('domicilios.html') },
          { label: 'Menú web (clientes)', accelerator: 'CmdOrCtrl+5', click: () => abrir('index.html') },
          { label: 'Simulador WhatsApp', accelerator: 'CmdOrCtrl+6', click: () => abrir('whatsapp-sim.html') },
          { type: 'separator' },
          { label: 'Abrir en el navegador', click: () => mainWindow && shell.openExternal(mainWindow.webContents.getURL()) },
          { type: 'separator' },
          { label: 'Salir', role: 'quit' }
        ]
      },
      {
        label: 'Ver',
        submenu: [
          { label: 'Recargar', accelerator: 'F5', click: () => mainWindow && mainWindow.webContents.reload() },
          { label: 'Pantalla completa', accelerator: 'F11', role: 'togglefullscreen' },
          { type: 'separator' },
          { label: 'Acercar', role: 'zoomIn' },
          { label: 'Alejar', role: 'zoomOut' },
          { label: 'Tamaño normal', role: 'resetZoom' }
        ]
      },
      {
        label: 'Ayuda',
        submenu: [
          { label: 'Buscar actualizaciones', click: () => actualizador && actualizador.buscarAhora() },
          { label: `Versión ${app.getVersion()}`, enabled: false },
          { type: 'separator' },
          { label: 'Carpeta de datos (data.json y copias)', click: () => shell.openPath(process.env.ARY_DATA_DIR || app.getPath('userData')) },
          { label: 'Herramientas de desarrollo', accelerator: 'CmdOrCtrl+Shift+I', click: () => mainWindow && mainWindow.webContents.toggleDevTools() }
        ]
      }
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(plantilla));
  }

  async function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 1024,
      minHeight: 700,
      title: 'Ary la arepa',
      icon: path.join(__dirname, 'build', 'icon.png'),
      autoHideMenuBar: true, // el menú aparece al presionar Alt
      backgroundColor: '#0a0a0a',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true
      }
    });
    crearMenu();

    // Los enlaces externos (WhatsApp, mapas) se abren en el navegador normal
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (BASE && url.startsWith(BASE)) return { action: 'allow' };
      shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.on('closed', () => { mainWindow = null; });

    try {
      PUERTO = await iniciado;
      BASE = `http://127.0.0.1:${PUERTO}`;
      if (PUERTO !== 3000) mainWindow.setTitle(`Ary la arepa (puerto ${PUERTO})`);
      await esperarServidor();
      mainWindow.loadURL(`${BASE}/pos.html`);
      // Actualizaciones automáticas desde GitHub (solo en el programa instalado)
      if (!actualizador) actualizador = iniciarActualizador({ obtenerVentana: () => mainWindow, log: (...a) => console.log(...a) });
    } catch (e) {
      console.error('No arrancó el sistema:', e);
      const ocupado = e && e.code === 'EADDRINUSE';
      dialog.showErrorBox('Ary la arepa',
        (ocupado
          ? 'No se pudo iniciar el sistema: los puertos 3000 a 3010 están ocupados.\n\n' +
            'Puede que una versión anterior del programa siga abierta. Ciérrala desde el Administrador de tareas o reinicia el computador.'
          : `No se pudo iniciar el sistema.\n\nDetalle: ${(e && e.message) || e}`) +
        `\n\nRegistro del error: ${archivoLog}`);
      app.quit();
    }
  }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(createWindow);

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
