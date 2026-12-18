// Демонстрація DLQ: повідомлення проходить перевірку формату в приймачі,
// але обробник відхиляє його (температура за межами діапазону датчика).
import { createClient } from './client.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const client = createClient(config);
const sensor = config.sensors.find((s) => s.type === 'temperature');

const body = {
  sensor_id: sensor.id,
  sensor_type: 'temperature',
  value: 9999,
  unit: 'C',
  location: sensor.location,
  measured_at: new Date().toISOString(),
};
console.log('Надсилаю:', JSON.stringify(body));
console.log('Відповідь:', JSON.stringify(await client.sendMeasurement(body)));
