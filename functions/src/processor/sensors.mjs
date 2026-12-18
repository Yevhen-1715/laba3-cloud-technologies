import { MAX_IMAGE_BYTES } from '../shared/validation.mjs';

const round = (n) => Math.round(n * 1000) / 1000;

function convert(m, converters) {
  const toBase = converters[m.unit];
  if (!toBase) throw new Error(`невідома одиниця "${m.unit}" для ${m.sensor_type}`);
  return round(toBase(m.value));
}

function assertRange(value, min, max, unit) {
  if (value < min || value > max) {
    throw new Error(`значення ${value} ${unit} поза діапазоном датчика [${min}, ${max}]`);
  }
}

// Кожен обробник отримує вимірювання і попереднє значення цього датчика (або null),
// а повертає нормалізоване значення, відхилення та ознаку аномалії.
// Неможливе значення — це помилка датчика: виняток відправить повідомлення в DLQ.
// Можливе, але підозріле значення зберігається з позначкою anomaly.

function temperature(m, previous) {
  const value = convert(m, { C: (v) => v, F: (v) => ((v - 32) * 5) / 9, K: (v) => v - 273.15 });
  assertRange(value, -40, 85, 'C');
  const delta = previous === null ? null : round(value - previous);
  const anomaly = delta !== null && Math.abs(delta) > 5 ? `стрибок температури на ${delta} C` : null;
  return { value, unit: 'C', delta, anomaly };
}

function humidity(m, previous) {
  const value = convert(m, { '%': (v) => v });
  assertRange(value, 0, 100, '%');
  const delta = previous === null ? null : round(value - previous);
  let anomaly = null;
  if (delta !== null && Math.abs(delta) > 15) anomaly = `стрибок вологості на ${delta} %`;
  else if (value > 90) anomaly = 'ризик конденсату: вологість понад 90 %';
  return { value, unit: '%', delta, anomaly };
}

function illuminance(m, previous) {
  const value = convert(m, { lx: (v) => v, klx: (v) => v * 1000 });
  assertRange(value, 0, 200_000, 'lx');
  const delta = previous === null ? null : round(value - previous);
  // Освітленість змінюється на порядки (хмара, вимикач), тому важлива не різниця, а відношення
  const ratio = previous === null ? 1 : (value + 1) / (previous + 1);
  const anomaly = ratio > 10 || ratio < 0.1 ? `освітленість змінилась у ${round(ratio)} раза` : null;
  return { value, unit: 'lx', delta, anomaly };
}

async function camera(m, _previous, { headObject }) {
  if (!m.object_key.startsWith(`camera/${m.sensor_id}/`)) {
    throw new Error(`object_key ${m.object_key} не належить камері ${m.sensor_id}`);
  }
  const object = await headObject(m.object_key); // виняток, якщо файл не завантажено
  if (object.ContentLength > MAX_IMAGE_BYTES) throw new Error('знімок більший за 1 МБ');
  const anomaly = object.ContentLength === m.value ? null : 'розмір файлу не збігається із заявленим';
  return { value: object.ContentLength, unit: 'B', delta: null, anomaly };
}

const handlers = { temperature, humidity, illuminance, camera };

export async function processMeasurement(m, previous, deps) {
  const handle = handlers[m.sensor_type];
  if (!handle) throw new Error(`невідомий sensor_type "${m.sensor_type}"`);
  return handle(m, previous, deps);
}
