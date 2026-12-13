// actualizador.js - Actualizaciones automáticas del programa instalado
//
// Revisa en GitHub (sección Releases del repositorio) si hay una versión nueva:
// al abrir el programa y luego cada hora. La descarga en segundo plano sin
// interrumpir la caja y, cuando está lista, pregunta si reiniciar. Si se
// responde "Más tarde", se instala sola al cerrar el programa.
// Los datos (ventas, menú, cajeros) están en otra carpeta y no se tocan.
//
// Para probar con un servidor propio: variable de entorno ARY_UPDATE_URL
// (carpeta web con latest.yml y el instalador).

const { app, dialog } = require('electron');

const UNA_HORA = 60 * 60 * 1000;

function iniciarActualizador({ obtenerVentana, log = console.log }) {
  if (!app.isPackaged) return { buscarAhora: async () => dialog.showMessageBox({ message: 'Las actualizaciones solo funcionan en el programa instalado.' }) };

  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    log('⚠️ Actualizador no disponible:', e.message);
    return { buscarAhora: async () => {} };
  }

  autoUpdater.autoDownload = true;           // descargar en segundo plano
  autoUpdater.autoInstallOnAppQuit = true;   // si dicen "Más tarde", se instala al cerrar
  autoUpdater.logger = { info: m => log('[actualizador]', m), warn: m => log('[actualizador]', m), error: m => log('[actualizador] error:', m), debug: () => {} };
  if (process.env.ARY_UPDATE_URL) autoUpdater.setFeedURL({ provider: 'generic', url: process.env.ARY_UPDATE_URL });

  let manual = false;          // el usuario pidió buscar desde el menú
  let preguntando = false;
  let listaParaInstalar = null;

  const ventana = () => { const v = obtenerVentana(); return v && !v.isDestroyed() ? v : null; };
  const mensaje = (opciones) => (ventana() ? dialog.showMessageBox(ventana(), opciones) : dialog.showMessageBox(opciones));

  autoUpdater.on('update-available', info => {
    log(`⬇️ Versión ${info.version} disponible, descargando...`);
    if (manual) mensaje({ type: 'info', title: 'Actualización', message: `Hay una versión nueva (${info.version}).`, detail: 'Se está descargando en segundo plano. Te aviso cuando esté lista; puedes seguir trabajando.' });
    manual = false;
  });

  autoUpdater.on('update-not-available', () => {
    if (manual) mensaje({ type: 'info', title: 'Actualización', message: 'El programa está al día.', detail: `Versión instalada: ${app.getVersion()}` });
    manual = false;
  });

  autoUpdater.on('error', err => {
    log('⚠️ No se pudo revisar actualizaciones:', err && err.message);
    if (manual) mensaje({ type: 'warning', title: 'Actualización', message: 'No se pudo revisar si hay actualizaciones.', detail: 'Revisa la conexión a internet e intenta de nuevo más tarde. El programa sigue funcionando normal.' });
    manual = false;
  });

  autoUpdater.on('update-downloaded', async info => {
    listaParaInstalar = info.version;
    log(`✓ Versión ${info.version} descargada y lista para instalar.`);
    if (preguntando) return;
    preguntando = true;
    const { response } = await mensaje({
      type: 'info',
      buttons: ['Reiniciar y actualizar', 'Más tarde'],
      defaultId: 0,
      cancelId: 1,
      title: 'Actualización lista',
      message: `La versión ${info.version} de Ary la arepa está lista.`,
      detail: 'El programa se cerrará unos segundos para actualizarse. Las ventas y datos no se borran.\n\n' +
        'Si eliges "Más tarde", se instalará sola la próxima vez que cierres el programa.'
    });
    preguntando = false;
    if (response === 0) setImmediate(() => autoUpdater.quitAndInstall(false, true));
  });

  const buscar = () => autoUpdater.checkForUpdates().catch(err => log('⚠️ Actualizador:', err && err.message));

  // Primera revisión poco después de abrir (para no demorar el arranque) y luego cada hora
  setTimeout(buscar, 15 * 1000);
  setInterval(buscar, UNA_HORA);

  return {
    buscarAhora: async () => {
      if (listaParaInstalar) {
        const { response } = await mensaje({
          type: 'info', buttons: ['Reiniciar y actualizar', 'Más tarde'], defaultId: 0, cancelId: 1,
          title: 'Actualización lista', message: `La versión ${listaParaInstalar} ya está descargada.`
        });
        if (response === 0) autoUpdater.quitAndInstall(false, true);
        return;
      }
      manual = true;
      buscar();
    }
  };
}

module.exports = { iniciarActualizador };
