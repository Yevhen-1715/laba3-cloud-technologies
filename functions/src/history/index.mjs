import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getPool } from '../shared/db.mjs';
import { json } from '../shared/http.mjs';
import { log } from '../shared/log.mjs';
import { BUCKET, s3 } from '../shared/s3.mjs';
import { parseHistoryRequest } from './query.mjs';

const IMAGE_URL_TTL_SECONDS = 600;
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

// Оброблені дані: нормалізоване значення, відхилення, аномалії.
async function readSql({ sensorId, from, to, limit }) {
  const { rows } = await getPool().query(
    `SELECT sensor_id, sensor_type, value, unit, lat, lon, measured_at, delta, anomaly, object_key
     FROM measurements
     WHERE sensor_id = $1 AND measured_at BETWEEN $2 AND $3
     ORDER BY measured_at DESC
     LIMIT $4`,
    [sensorId, from, to, limit],
  );
  return rows.map(({ lat, lon, object_key, ...row }) => ({
    ...row,
    location: { lat, lon },
    ...(object_key && { object_key }),
  }));
}

// Первинні дані: саме те, що надіслав датчик.
async function readNosql({ sensorId, from, to, limit }) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await dynamo.send(
      new QueryCommand({
        TableName: process.env.RAW_TABLE,
        KeyConditionExpression: 'sensor_id = :id AND measured_at BETWEEN :from AND :to',
        ExpressionAttributeValues: { ':id': sensorId, ':from': from, ':to': to },
        ScanIndexForward: false, // від найновіших
        Limit: limit - items.length,
        ExclusiveStartKey,
      }),
    );
    items.push(...page.Items);
    ExclusiveStartKey = page.LastEvaluatedKey; // відповідь обмежена 1 МБ, далі — наступна сторінка
  } while (ExclusiveStartKey && items.length < limit);

  return items.map(({ expires_at, message_id, received_at, ...item }) => item);
}

// Підпис рахується локально, без звернення до S3.
async function withImageUrl({ object_key, ...item }) {
  if (!object_key) return item;
  const image_url = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: BUCKET, Key: object_key }),
    { expiresIn: IMAGE_URL_TTL_SECONDS },
  );
  return { ...item, object_key, image_url };
}

// GET /sensors/{sensor_id}/history?from=&to=&limit=&source=sql|nosql
export async function handler(event) {
  const { errors, query } = parseHistoryRequest(event);
  if (errors.length) return json(400, { error: 'validation_failed', details: errors });

  try {
    const items = query.source === 'nosql' ? await readNosql(query) : await readSql(query);
    return json(200, await Promise.all(items.map(withImageUrl)));
  } catch (error) {
    log('error', 'не вдалося прочитати історію', { error: error.message, ...query });
    return json(503, { error: 'storage_unavailable' });
  }
}
