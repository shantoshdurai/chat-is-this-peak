import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { buildAppIcons } from './generate-icon.mjs';

const require = createRequire(import.meta.url);
const { rcedit } = require('rcedit');
const root = process.cwd();
const buildDir = path.join(root, 'build');
const releaseDir = path.join(root, 'release');
const distDir = path.join(root, 'dist');

fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(releaseDir, { recursive: true });

console.log('[1/5] Building frontend with Vite...');
execFileSync('cmd', ['/c', 'npm', 'run', 'build'], { stdio: 'inherit', cwd: root });

console.log('[2/5] Bundling backend server with esbuild...');
const esbuild = require('esbuild');
await esbuild.build({
  entryPoints: [path.join(root, 'server', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: path.join(buildDir, 'server.cjs'),
  external: ['vite', 'node:sea'],
  logLevel: 'info'
});

console.log('[3/5] Collecting embedded assets...');
const assets = {};
function walkDist(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDist(full);
    } else {
      const rel = path.relative(distDir, full).replace(/\\/g, '/');
      assets[`dist/${rel}`] = full;
    }
  }
}
walkDist(distDir);

for (const packFile of ['gaming-chaos.json', 'viral-stream-2026.json']) {
  const full = path.join(root, 'data', 'packs', packFile);
  if (fs.existsSync(full)) {
    assets[`packs/${packFile}`] = full;
  }
}

const seaConfigPath = path.join(buildDir, 'sea-config.json');
const blobPath = path.join(buildDir, 'sea-prep.blob');
fs.writeFileSync(
  seaConfigPath,
  JSON.stringify(
    {
      main: path.join(buildDir, 'server.cjs'),
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useCodeCache: false,
      assets
    },
    null,
    2
  )
);

console.log('[4/5] Generating Node SEA blob...');
execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], { stdio: 'inherit', cwd: root });

console.log('[5/5] Injecting icon + blob into ChatIsThisPeak.exe...');
const icoPath = path.join(buildDir, 'app.ico');
buildAppIcons(icoPath);

const exePath = path.join(releaseDir, 'ChatIsThisPeak.exe');
fs.copyFileSync(process.execPath, exePath);
await rcedit(exePath, {
  icon: icoPath,
  'version-string': {
    ProductName: 'Chat, Is This Peak?',
    FileDescription: 'Local-first OBS stream chat engine',
    CompanyName: 'ChatIsThisPeak'
  }
});

const postjectBin = require.resolve('postject/dist/cli.js');
execFileSync(
  process.execPath,
  [
    postjectBin,
    exePath,
    'NODE_SEA_BLOB',
    blobPath,
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'
  ],
  { stdio: 'inherit', cwd: root }
);

const sizeMb = (fs.statSync(exePath).size / (1024 * 1024)).toFixed(1);
console.log(`\nDone! Built standalone Windows executable (${sizeMb} MB):`);
console.log(`  ${exePath}\n`);
