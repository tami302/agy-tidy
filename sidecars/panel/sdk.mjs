// AGY Tidy — Official Antigravity Sidecar SDK Loader (Zero External Dependencies)
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    // Windows builds may expose sidecar_sdk via NODE_PATH without ESM resolution.
    const file = createRequire(import.meta.url).resolve('sidecar_sdk');
    return import(pathToFileURL(file).href);
  }
}
