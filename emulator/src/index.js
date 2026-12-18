import { createClient } from './client.js';
import { loadConfig } from './config.js';
import { renderSnapshot } from './png.js';
import { createSensor } from './sensors.js';

const MAX_IN_FLIGHT = 200; // якщо приймач не встигає, пропускаємо вимірювання, а не з'їдаємо пам'ять

const log = (message) => console.log(`${new Date().toISOString()} ${message}`);

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(`Помилка конфігурації: ${error.message}`);
  process.exit(1);
}

const client = createClient(config);
const stats = { sent: 0, errors: 0, skipped: 0 };
const perSensor = {};
const inFlight = new Set();

function track(id, send) {
  if (inFlight.size >= MAX_IN_FLIGHT) {
    stats.skipped++;
    return;
  }
  const task = send()
    .then(() => {
      stats.sent++;
      perSensor[id] = (perSensor[id] ?? 0) + 1;
    })
    .catch((error) => {
      stats.errors++;
      log(`ПОМИЛКА ${id}: ${error.message}`);
    })
    .finally(() => inFlight.delete(task));
  inFlight.add(task);
}

const report = (title) =>
  log(
    `${title}: надіслано=${stats.sent} помилок=${stats.errors} пропущено=${stats.skipped} ` +
      `в_дорозі=${inFlight.size} ${JSON.stringify(perSensor)}`,
  );

const timers = config.sensors.map((sensor) => {
  const read = createSensor(sensor, config.spikeProbability);
  log(`Датчик ${sensor.id} (${sensor.type}): кожні ${sensor.intervalMs} мс`);
  return setInterval(() => track(sensor.id, () => client.sendMeasurement(read())), sensor.intervalMs);
});

if (config.camera?.enabled) {
  const { camera } = config;
  const shoot = () => track(camera.id, () => client.sendSnapshot(camera, renderSnapshot()));
  log(`Камера ${camera.id}: кожні ${camera.intervalMs} мс`);
  shoot();
  timers.push(setInterval(shoot, camera.intervalMs));
}
timers.push(setInterval(() => report('Статистика'), config.statsIntervalSeconds * 1000));

let stopping = false;
async function stop(reason) {
  if (stopping) return;
  stopping = true;
  timers.forEach(clearInterval);
  clearTimeout(deadline);
  log(`Зупинка: ${reason}`);
  await Promise.allSettled(inFlight);
  report('Підсумок');
}

log(`Надсилаю на ${config.apiUrl} протягом ${config.durationSeconds} с`);
const deadline = setTimeout(() => stop('час вийшов'), config.durationSeconds * 1000);
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
