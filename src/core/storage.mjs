// AGY Tidy — Atomic JSON Storage & Cross-Platform Data Paths (Zero Dependencies)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { detectDefaultLocale, normalizeLocale } from './i18n.mjs';

export function resolveDataDir(customDir = '', env = process.env) {
  if (customDir) return path.resolve(customDir);
  if (env?.AGY_TIDY_DATA_DIR) return path.resolve(env.AGY_TIDY_DATA_DIR);
  return path.join(os.homedir(), '.gemini', 'config', 'agy-tidy');
}

export function readJsonSafeSync(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeJsonAtomicSync(filePath, value) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const payload = JSON.stringify(value, null, 2) + '\n';
  try {
    fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.renameSync(tmp, filePath);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (err?.code !== 'EPERM' && err?.code !== 'EBUSY' && err?.code !== 'EACCES') {
          break;
        }
      }
    }
    if (lastErr) {
      // Fallback on Windows when AV/indexer transiently locks target during rename.
      if (lastErr.code === 'EPERM' || lastErr.code === 'EBUSY' || lastErr.code === 'EACCES') {
        fs.writeFileSync(filePath, payload, { encoding: 'utf8', mode: 0o600 });
        try { fs.unlinkSync(tmp); } catch {}
        return;
      }
      throw lastErr;
    }
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

export const AUTO_SORT_MODES = ['off', 'star-first', 'active-first'];

export function normalizeAutoSortPinned(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'star-first' || s === 'active-first') return s;
  return 'off';
}

export function createPreferencesStore(filePath, { env = process.env, log = () => {} } = {}) {
  const defaultPrefs = () => ({
    locale: detectDefaultLocale(env),
    topbarCapsule: true,
    autoSortPinned: 'off',
  });

  function load() {
    const raw = readJsonSafeSync(filePath, null);
    const base = defaultPrefs();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
    return {
      locale: raw.locale ? normalizeLocale(raw.locale) : base.locale,
      topbarCapsule: raw.topbarCapsule !== false,
      autoSortPinned: normalizeAutoSortPinned(raw.autoSortPinned),
    };
  }

  let current = load();

  function get() {
    return { ...current };
  }

  function update(patch = {}) {
    const next = { ...current };
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      if (typeof patch.locale === 'string' && patch.locale.trim()) {
        next.locale = normalizeLocale(patch.locale);
      }
      if (typeof patch.topbarCapsule === 'boolean') {
        next.topbarCapsule = patch.topbarCapsule;
      }
      if (typeof patch.autoSortPinned === 'string') {
        next.autoSortPinned = normalizeAutoSortPinned(patch.autoSortPinned);
      }
    }
    try {
      writeJsonAtomicSync(filePath, next);
    } catch (err) {
      log(`[storage] failed to save preferences to ${filePath}: ${err?.message || err}`);
      throw err;
    }
    current = next;
    return get();
  }

  return { get, update };
}
