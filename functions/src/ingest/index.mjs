import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { json, parseJsonBody } from '../shared/http.mjs';
import { log } from '../shared/log.mjs';
import { validateMeasurement } from '../shared/validation.mjs';

const sqs = new SQSClient({});

// POST /measurements: перевірити формат, покласти в чергу, відповісти. Без обробки.
export async function handler(event) {
  const body = parseJsonBody(event);
  if (!body) return json(400, { error: 'validation_failed', details: ["тіло запиту має бути JSON-об'єктом"] });

  const details = validateMeasurement(body);
  if (details.length) return json(400, { error: 'validation_failed', details });

  // У чергу йдуть лише відомі поля: зайві дані клієнта далі не передаються
  const { sensor_id, sensor_type, value, unit, location, measured_at, object_key } = body;
  const message = {
    sensor_id, sensor_type, value, unit,
    location: { lat: location.lat, lon: location.lon },
    measured_at,
    ...(sensor_type === 'camera' && { object_key }),
  };

  try {
    const { MessageId } = await sqs.send(
      new SendMessageCommand({ QueueUrl: process.env.QUEUE_URL, MessageBody: JSON.stringify(message) }),
    );
    return json(202, { message_id: MessageId });
  } catch (error) {
    log('error', 'не вдалося покласти повідомлення в чергу', { error: error.message });
    return json(503, { error: 'queue_unavailable' });
  }
}
