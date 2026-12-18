export const SENSOR_TYPES = ['temperature', 'humidity', 'illuminance', 'camera'];
export const MAX_IMAGE_BYTES = 1024 * 1024;

const SENSOR_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|\+00:00)$/;

export const isSensorId = (value) => typeof value === 'string' && SENSOR_ID.test(value);

// Зводить час до єдиного вигляду 2026-12-16T10:00:00.000Z або повертає null.
// Рядки однакової довжини в UTC сортуються так само, як і самі моменти часу,
// тому їх можна використовувати як ключ сортування в DynamoDB.
export function normalizeTime(value) {
  if (typeof value !== 'string' || !ISO_UTC.test(value)) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const iso = date.toISOString();
  // JavaScript мовчки перетворює 30 лютого на 2 березня — такі дати відхиляємо
  return iso.slice(0, 19) === value.slice(0, 19) ? iso : null;
}

const inRange = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;

export function validateMeasurement(m) {
  const errors = [];
  if (!isSensorId(m.sensor_id)) {
    errors.push('sensor_id: рядок 1-64 символи з набору A-Z a-z 0-9 _ -');
  }
  if (!SENSOR_TYPES.includes(m.sensor_type)) {
    errors.push(`sensor_type: одне з ${SENSOR_TYPES.join(', ')}`);
  }
  if (!Number.isFinite(m.value)) errors.push('value: число');
  if (typeof m.unit !== 'string' || !m.unit || m.unit.length > 16) {
    errors.push('unit: непорожній рядок до 16 символів');
  }
  if (!inRange(m.location?.lat, 90) || !inRange(m.location?.lon, 180)) {
    errors.push("location: об'єкт з lat [-90, 90] і lon [-180, 180]");
  }
  if (!normalizeTime(m.measured_at)) {
    errors.push('measured_at: час ISO 8601 в UTC, наприклад 2026-12-16T10:00:00.000Z');
  }
  if (m.sensor_type === 'camera' && (typeof m.object_key !== 'string' || !m.object_key)) {
    errors.push("object_key: обов'язковий для camera");
  }
  return errors;
}
