const round = (n) => Math.round(n * 100) / 100;

// Випадкове блукання в межах [min, max]: сусідні значення близькі, як у реального датчика.
// Зрідка видає різкий стрибок, щоб функції-обробнику було що позначити аномалією.
export function createSensor(sensor, spikeProbability = 0, random = Math.random) {
  let current = sensor.start;

  return function read() {
    current += (random() * 2 - 1) * sensor.step;
    current = Math.min(sensor.max, Math.max(sensor.min, current));
    const spike = random() < spikeProbability ? sensor.spike : 0;

    return {
      sensor_id: sensor.id,
      sensor_type: sensor.type,
      value: round(current + spike),
      unit: sensor.unit,
      location: sensor.location,
      measured_at: new Date().toISOString(),
    };
  };
}
