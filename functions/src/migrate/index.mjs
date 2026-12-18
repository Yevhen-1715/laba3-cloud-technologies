import { getPool } from '../shared/db.mjs';
import { schema } from './schema.mjs';

// База в приватній мережі, тому схему створює функція. Її викликає Terraform після створення RDS.
// Повторний виклик безпечний і показує наповнення бази.
export async function handler() {
  const db = getPool();
  await db.query(schema);
  const { rows } = await db.query(
    `SELECT sensor_id, count(*)::int AS rows, count(anomaly)::int AS anomalies,
            min(measured_at) AS first, max(measured_at) AS last
     FROM measurements GROUP BY sensor_id ORDER BY sensor_id`,
  );
  return { status: 'ok', sensors: rows };
}
