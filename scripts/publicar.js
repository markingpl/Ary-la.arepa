// scripts/publicar.js - Publica una versión nueva del programa en GitHub Releases.
// Los programas instalados la detectan solos (al abrir y cada hora), la descargan
// y preguntan si reiniciar para actualizarse.
//
// Uso:
//   npm run publicar            -> sube la versión 1.2.0 a 1.2.1 (arreglos)
//   npm run publicar -- minor   -> 1.2.0 a 1.3.0 (funciones nuevas)
//   npm run publicar -- 1.5.0   -> una versión exacta
//
// Necesita una clave de GitHub (token) con permiso para el repositorio:
//   - en la variable de entorno GH_TOKEN, o
//   - guardada en el archivo  %USERPROFILE%\.ary-github-token  (fuera del proyecto,
//     para que nunca se suba a GitHub).

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const raiz = path.join(__dirname, '..');
const archivoToken = path.join(os.homedir(), '.ary-github-token');

function obtenerToken() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim();
  if (fs.existsSync(archivoToken)) return fs.readFileSync(archivoToken, 'utf8').trim();
  return '';
}

const token = obtenerToken();
if (!token) {
  console.error(`\n⛔ Falta la clave de GitHub (token).\n` +
    `   Créala en GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens,\n` +
    `   con acceso al repositorio Ary-la.arepa y permiso "Contents: Read and write".\n` +
    `   Luego guárdala en el archivo: ${archivoToken}\n`);
  process.exit(1);
}

const tipo = process.argv[2] || 'patch';
const correr = (cmd, env = {}) => execSync(cmd, { cwd: raiz, stdio: 'inherit', env: { ...process.env, ...env } });

const antes = require(path.join(raiz, 'package.json')).version;
correr(`npm version ${tipo} --no-git-tag-version --allow-same-version`);
const version = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8')).version;
console.log(`\n📦 Publicando la versión ${version} (antes ${antes})...\n`);

try {
  correr('npm run css');
  correr('npx electron-builder --win --publish always', { GH_TOKEN: token });
} catch (e) {
  console.error(`\n⛔ No se pudo publicar la versión ${version}. El número de versión quedó en ${version}; ` +
    `corrige el error y vuelve a ejecutar "npm run publicar -- ${version}".`);
  process.exit(1);
}

console.log(`\n✅ Versión ${version} publicada: https://github.com/markingpl/Ary-la.arepa/releases/tag/v${version}\n` +
  `   Los programas instalados la descargarán solos en la próxima hora (o al abrirse).\n` +
  `   Recuerda hacer commit del cambio de versión en package.json.\n`);
