// main.js - Proceso principal de Electron
const { app, BrowserWindow, Menu, dialog } = require('electron');
const path = require('path');

// En la app instalada, guardar data.json en la carpeta de datos del usuario
// (la carpeta del programa es de solo lectura y los datos se perderían)
if (app.isPackaged && !process.env.ARY_DATA_DIR) {
  process.env.ARY_DATA_DIR = app.getPath('userData');
}

// Levanta server.js internamente
require('./server.js');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'Ary la arepa - Sistema Local / Nube',
    icon: path.join(__dirname, 'public', 'img', 'mascota.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // Ocultar barra de menú por defecto para aspecto POS limpio
  Menu.setApplicationMenu(null);

  // Carga la interfaz local del POS
  mainWindow.loadURL('http://localhost:3000/pos.html');

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Asegurar instancia única (evitar abrir el programa 2 veces al mismo tiempo)
const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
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