import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { setTimeout as sleep } from 'node:timers/promises';
import { getPool } from '../shared/db.mjs';
import { log } from '../shared/log.mjs';
import { BUCKET, s3 } from '../shared/s3.mjs';
import { normalizeTime, validateMeasurement } from '../shared/validation.mjs';
import { processMeasurement } from './sensors.mjs';

const RAW_TTL_DAYS = 30;
const DYNAMO_BATCH = 25; // обмеження BatchWriteItem

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const headObject = (Key) => s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key }));

function parse(record) {
  const measurement = JSON.parse(record.body);
  const errors = validateMeasurement(measurement);
  if (errors.length) throw new Error(errors.join('; '));
  measurement.measured_at = normalizeTime(measurement.measured_at);
  return { messageId: record.messageId, sentAt: Number(record.attributes.SentTimestamp), measurement };
}

// Первинні дані пишуться до обробки, тож у DynamoDB є й ті значення, що потім потраплять у DLQ.
// Put за тим самим ключем перезаписує запис, тому повторна доставка дубля не створює.
async function saveRaw(entries) {
  const items = new Map(); // BatchWriteItem не приймає двох однакових ключів в одному запиті
  for (const { messageId, sentAt, measurement } of entries) {
    items.set(`${measurement.sensor_id}#${measurement.measured_at}`, {
      ...measurement,
      message_id: messageId,
      received_at: new Date(sentAt).toISOString(),
      expires_at: Math.floor(sentAt / 1000) + RAW_TTL_DAYS * 86_400,
    });
  }
  const requests = [...items.values()].map((Item) => ({ PutRequest: { Item } }));

  for (let i = 0; i < requests.length; i += DYNAMO_BATCH) {
    let pending = { [process.env.RAW_TABLE]: requests.slice(i, i + DYNAMO_BATCH) };
    for (let attempt = 0; Object.keys(pending).length; attempt++) {
      if (attempt === 4) throw new Error('DynamoDB не прийняла всі записи');
      if (attempt) await sleep(50 * 2 ** attempt);
      const result = await dynamo.send(new BatchWriteCommand({ RequestItems: pending }));
      pending = result.UnprocessedItems ?? {};
    }
  }
}

async function previousValue(db, { sensor_id, measured_at }) {
  const { rows } = await db.query(
    `SELECT value FROM measurements
     WHERE sensor_id = $1 AND measured_at < $2
     ORDER BY measured_at DESC LIMIT 1`,
    [sensor_id, measured_at],
  );
  return rows.length ? rows[0].value : null;
}

// Повертає false, якщо таке вимірювання вже є в базі.
async function saveProcessed(db, { messageId, measurement: m }, result) {
  const { rowCount } = await db.query(
    `INSERT INTO measurements
       (sensor_id, measured_at, sensor_type, value, unit, raw_value, raw_unit,
        lat, lon, delta, anomaly, object_key, message_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (sensor_id, measured_at) DO NOTHING`,
    [
      m.sensor_id, m.measured_at, m.sensor_type, result.value, result.unit, m.value, m.unit,
      m.location.lat, m.location.lon, result.delta, result.anomaly, m.object_key ?? null, messageId,
    ],
  );
  return rowCount === 1;
}

// Тригер — пакет повідомлень із SQS. Функція повертає лише ті, що не вдалося обробити:
// SQS видалить решту, а ці доставить знову або після maxReceiveCount спроб перемістить у DLQ.
export async function handler(event) {
  const failures = [];
  const fail = (record, error) => {
    failures.push({ itemIdentifier: record.messageId });
    log('error', 'повідомлення не оброблено', {
      message_id: record.messageId,
      attempt: Number(record.attributes.ApproximateReceiveCount),
      error: error.message,
      body: record.body,
    });
  };

  const entries = [];
  for (const record of event.Records) {
    try {
      entries.push({ record, ...parse(record) });
    } catch (error) {
      fail(record, error);
    }
  }

  // Виняток тут повертає в чергу весь пакет: обидва сховища ідемпотентні, повтор безпечний
  await saveRaw(entries);

  // Стандартна черга не гарантує порядку. Сортуємо пакет, щоб «попереднє» вимірювання
  // вже було в базі, коли рахується відхилення наступного.
  entries.sort((a, b) => a.measurement.measured_at.localeCompare(b.measurement.measured_at));

  const db = getPool();
  const counts = { saved: 0, duplicates: 0, anomalies: 0 };
  for (const entry of entries) {
    const { measurement } = entry;
    try {
      const previous = await previousValue(db, measurement);
      const result = await processMeasurement(measurement, previous, { headObject });
      if (!(await saveProcessed(db, entry, result))) {
        counts.duplicates++;
        continue;
      }
      counts.saved++;
      if (result.anomaly) {
        counts.anomalies++;
        log('warn', 'аномалія', { sensor_id: measurement.sensor_id, value: result.value, anomaly: result.anomaly });
      }
    } catch (error) {
      fail(entry.record, error);
    }
  }

  log('info', 'пакет оброблено', { received: event.Records.length, ...counts, failed: failures.length });
  return { batchItemFailures: failures };
}
