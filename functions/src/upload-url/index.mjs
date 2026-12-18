import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { json, parseJsonBody } from '../shared/http.mjs';
import { BUCKET, s3 } from '../shared/s3.mjs';
import { isSensorId, MAX_IMAGE_BYTES } from '../shared/validation.mjs';

const UPLOAD_TTL_SECONDS = 300;
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' };

// POST /uploads: видає підписаний URL, за яким камера сама кладе знімок в S3.
export async function handler(event) {
  const { sensor_id, content_type, content_length } = parseJsonBody(event) ?? {};
  const details = [];
  if (!isSensorId(sensor_id)) details.push('sensor_id: рядок 1-64 символи з набору A-Z a-z 0-9 _ -');
  if (!Object.hasOwn(EXTENSIONS, content_type)) details.push('content_type: image/png або image/jpeg');
  if (!Number.isInteger(content_length) || content_length < 1 || content_length > MAX_IMAGE_BYTES) {
    details.push(`content_length: ціле число від 1 до ${MAX_IMAGE_BYTES}`);
  }
  if (details.length) return json(400, { error: 'validation_failed', details });

  // Ключ обирає сервер: клієнт не може записати в чуже місце сховища
  const day = new Date().toISOString().slice(0, 10);
  const object_key = `camera/${sensor_id}/${day}/${randomUUID()}.${EXTENSIONS[content_type]}`;

  const upload_url = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: object_key,
      ContentType: content_type,
      ContentLength: content_length,
      IfNoneMatch: '*', // запис лише якщо об'єкта ще немає: повторне використання URL дає 412
    }),
    {
      expiresIn: UPLOAD_TTL_SECONDS,
      // Ці заголовки входять у підпис: файл іншого типу чи розміру S3 відхилить (403)
      signableHeaders: new Set(['host', 'content-type', 'content-length', 'if-none-match']),
    },
  );

  return json(200, {
    upload_url,
    object_key,
    headers: { 'content-type': content_type, 'if-none-match': '*' },
    expires_in: UPLOAD_TTL_SECONDS,
  });
}
