import { readFileSync } from 'node:fs';

const MIN_INTERVAL_MS = 20;
const MAX_INTERVAL_MS = 100;

function between(name, value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} має бути числом від ${min} до ${max}, отримано: ${value}`);
  }
}

// Параметри датчиків беруться з config.json, а адреса і ключ — зі змінних середовища,
// щоб секрет не потрапив у репозиторій.
export function loadConfig(env = process.env) {
  const path = env.CONFIG_PATH ?? new URL('../config.json', import.meta.url);
  const file = JSON.parse(readFileSync(path, 'utf8'));

  const config = {
    ...file,
    apiUrl: (env.API_URL ?? file.apiUrl ?? '').replace(/\/+$/, ''),
    apiKey: env.API_KEY ?? '',
    durationSeconds: Number(env.DURATION_SECONDS ?? file.durationSeconds),
  };
  if (env.CAMERA_ENABLED !== undefined) {
    config.camera = { ...file.camera, enabled: env.CAMERA_ENABLED === 'true' };
  }

  if (!config.apiUrl) throw new Error('Не задано API_URL');
  if (!config.apiKey) throw new Error('Не задано API_KEY');
  between('durationSeconds', config.durationSeconds, 1, 600);
  for (const s of config.sensors) {
    between(`${s.id}.intervalMs`, s.intervalMs, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
  }
  if (config.camera?.enabled) {
    between('camera.intervalMs', config.camera.intervalMs, 10_000, 30_000);
  }
  return config;
}
