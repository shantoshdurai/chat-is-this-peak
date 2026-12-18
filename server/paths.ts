import fs from 'fs';
import path from 'path';

interface SeaApi {
  isSea: () => boolean;
  getRawAsset: (key: string) => ArrayBuffer;
  getAssetKeys?: () => string[];
}

function loadSea(): SeaApi | null {
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('node:sea') as SeaApi;
      if (mod && typeof mod.isSea === 'function') return mod;
    }
  } catch {
    // Not in SEA or running under ESM tsx dev
  }
  return null;
}

const seaApi = loadSea();

export function isSeaBinary(): boolean {
  return Boolean(seaApi?.isSea());
}

export function getSeaAssetBuffer(key: string): Buffer | null {
  if (!seaApi || !seaApi.isSea()) return null;
  try {
    const ab = seaApi.getRawAsset(key);
    return Buffer.from(ab);
  } catch {
    return null;
  }
}

let cachedDataRoot: string | null = null;

export function getDataRoot(): string {
  if (cachedDataRoot) return cachedDataRoot;

  if (process.env.PEAKCHAT_DATA_DIR) {
    cachedDataRoot = path.resolve(process.env.PEAKCHAT_DATA_DIR);
    return cachedDataRoot;
  }

  if (isSeaBinary()) {
    const portableDir = path.join(path.dirname(process.execPath), 'PeakChatData');
    try {
      fs.mkdirSync(portableDir, { recursive: true });
      const testFile = path.join(portableDir, '.write-check');
      fs.writeFileSync(testFile, 'ok');
      fs.unlinkSync(testFile);
      cachedDataRoot = portableDir;
      return cachedDataRoot;
    } catch {
      const appData = process.env.LOCALAPPDATA || process.env.APPDATA || process.cwd();
      cachedDataRoot = path.join(appData, 'ChatIsThisPeak');
      fs.mkdirSync(cachedDataRoot, { recursive: true });
      return cachedDataRoot;
    }
  }

  cachedDataRoot = path.resolve(process.cwd(), 'data');
  return cachedDataRoot;
}
