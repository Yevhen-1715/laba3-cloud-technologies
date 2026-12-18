import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHistoryRequest } from '../src/history/query.mjs';
import { processMeasurement } from '../src/processor/sensors.mjs';
import { normalizeTime, validateMeasurement } from '../src/shared/validation.mjs';

const valid = {
  sensor_id: 'temp-24', sensor_type: 'temperature', value: 21.5, unit: 'C',
  location: { lat: 49.8, lon: 24 }, measured_at: '2026-12-16T10:00:00.000Z',
};
const run = (fields, previous = null, deps) => processMeasurement({ ...valid, ...fields }, previous, deps);

test('валідація приймає коректне вимірювання', () => {
  assert.deepEqual(validateMeasurement(valid), []);
});

test('валідація називає кожне некоректне поле', () => {
  assert.equal(validateMeasurement({}).length, 6);
  for (const bad of [
    { sensor_id: 'a b' }, { sensor_type: 'x' }, { value: '21' }, { unit: '' },
    { location: { lat: 91, lon: 0 } }, { measured_at: '2026-12-16 10:00' }, { sensor_type: 'camera' },
  ]) assert.equal(validateMeasurement({ ...valid, ...bad }).length, 1, JSON.stringify(bad));
});

test('час зводиться до мілісекунд в UTC, неіснуючі дати відхиляються', () => {
  assert.equal(normalizeTime('2026-12-16T10:00:00+00:00'), '2026-12-16T10:00:00.000Z');
  assert.equal(normalizeTime('2026-02-30T10:00:00Z'), null);
  assert.equal(normalizeTime('2026-12-16T10:00:00+02:00'), null);
});

test('температура: перерахунок одиниць, відхилення, аномалія, діапазон', async () => {
  await assert.rejects(run({ value: 212, unit: 'F' }), /поза діапазоном/); // 100 C
  assert.equal((await run({ value: 68, unit: 'F' })).value, 20);
  assert.equal((await run({ value: 293.15, unit: 'K' })).value, 20);
  assert.deepEqual(await run({}, 21), { value: 21.5, unit: 'C', delta: 0.5, anomaly: null });
  assert.ok((await run({ value: 33 }, 21)).anomaly);
  await assert.rejects(run({ value: 9999 }), /поза діапазоном/);
  await assert.rejects(run({ unit: 'lx' }), /невідома одиниця/);
});

test('вологість: діапазон і конденсат', async () => {
  const h = { sensor_type: 'humidity', unit: '%' };
  assert.equal((await run({ ...h, value: 50 }, 45)).delta, 5);
  assert.match((await run({ ...h, value: 95 }, 94)).anomaly, /конденсат/);
  await assert.rejects(run({ ...h, value: 101 }), /поза діапазоном/);
});

test('освітленість: klx і зміна на порядок', async () => {
  const l = { sensor_type: 'illuminance' };
  assert.equal((await run({ ...l, value: 1.2, unit: 'klx' })).value, 1200);
  assert.equal((await run({ ...l, value: 500, unit: 'lx' }, 400)).anomaly, null);
  assert.ok((await run({ ...l, value: 60000, unit: 'lx' }, 400)).anomaly);
});

test('камера: ключ має належати датчику, файл — існувати', async () => {
  const c = { sensor_type: 'camera', sensor_id: 'cam-24', value: 10, unit: 'B' };
  const deps = { headObject: async () => ({ ContentLength: 10 }) };
  assert.equal((await run({ ...c, object_key: 'camera/cam-24/a.png' }, null, deps)).value, 10);
  await assert.rejects(run({ ...c, object_key: 'camera/other/a.png' }, null, deps), /не належить/);
});

test('параметри історії', () => {
  const parse = (q) => parseHistoryRequest({ pathParameters: { sensor_id: 'temp-24' }, queryStringParameters: q });
  assert.deepEqual(parse(undefined).errors, []);
  assert.equal(parse({ limit: '5' }).query.limit, 5);
  assert.equal(parse({ from: 'вчора', limit: '0', source: 'x' }).errors.length, 3);
  assert.equal(parse({ from: '2026-12-17T00:00:00Z', to: '2026-12-16T00:00:00Z' }).errors.length, 1);
});
