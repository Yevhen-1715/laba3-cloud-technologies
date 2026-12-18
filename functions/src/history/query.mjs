import { isSensorId, normalizeTime } from '../shared/validation.mjs';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

export function parseHistoryRequest(event) {
  const params = event.queryStringParameters ?? {};
  const errors = [];

  const sensorId = event.pathParameters?.sensor_id;
  if (!isSensorId(sensorId)) errors.push('sensor_id: некоректний ідентифікатор');

  const time = (name, fallback) => {
    if (params[name] === undefined) return fallback;
    const iso = normalizeTime(params[name]);
    if (!iso) errors.push(`${name}: час ISO 8601 в UTC, наприклад 2026-12-16T10:00:00Z`);
    return iso;
  };
  const from = time('from', '1970-01-01T00:00:00.000Z');
  const to = time('to', '9999-12-31T23:59:59.999Z');
  if (from && to && from > to) errors.push('from має бути не пізніше за to');

  const limit = params.limit === undefined ? DEFAULT_LIMIT : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    errors.push(`limit: ціле число від 1 до ${MAX_LIMIT}`);
  }

  const source = params.source ?? 'sql';
  if (!['sql', 'nosql'].includes(source)) errors.push('source: sql або nosql');

  return { errors, query: { sensorId, from, to, limit, source } };
}
