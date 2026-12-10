// main.js - Proceso principal de Electron (programa de escritorio)
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('path');
const http = require('http');

const PUERTO = process.env.PORT || 3000;
const BASE = `http://localhost:${PUERTO}`;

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

  // Levanta el servidor local (POS, cocina, admin, menú web y sincronización)
  require('./server.js');

  let mainWindow = null;

  // Espera a que el servidor local responda antes de abrir la pantalla
  function esperarServidor(intentos = 60) {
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
      if (url.startsWith(BASE)) return { action: 'allow' };
      shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.on('closed', () => { mainWindow = null; });

    try {
      await esperarServidor();
      mainWindow.loadURL(`${BASE}/pos.html`);
    } catch (e) {
      dialog.showErrorBox('Ary la arepa',
        `No se pudo iniciar el sistema en el puerto ${PUERTO}.\n\n` +
        'Puede que otro programa esté usando ese puerto. Cierra otros programas o reinicia el computador e intenta de nuevo.');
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
