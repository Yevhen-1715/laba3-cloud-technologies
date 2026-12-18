import { setTimeout as sleep } from 'node:timers/promises';

const TIMEOUT_MS = 10_000;
const ATTEMPTS = 3;

async function request(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await response.text(); // тіло треба дочитати, щоб з'єднання повернулося в пул
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
    // 4xx означає помилку в самому запиті, повтор не допоможе (крім 429)
    error.retryable = response.status >= 500 || response.status === 429;
    throw error;
  }
  return text;
}

export function createClient({ apiUrl, apiKey }) {
  async function postJson(path, body) {
    for (let attempt = 1; ; attempt++) {
      try {
        const text = await request(`${apiUrl}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
          body: JSON.stringify(body),
        });
        return JSON.parse(text);
      } catch (error) {
        if (error.retryable === false || attempt === ATTEMPTS) throw error;
        // Повтор надсилає те саме вимірювання з тим самим measured_at,
        // тому обробник розпізнає його як дубль.
        await sleep(200 * 2 ** attempt * (0.5 + Math.random()));
      }
    }
  }

  return {
    sendMeasurement: (measurement) => postJson('/measurements', measurement),

    // Три кроки: підписаний URL -> файл напряму в S3 -> звичайне повідомлення з ключем об'єкта.
    async sendSnapshot(camera, image) {
      const upload = await postJson('/uploads', {
        sensor_id: camera.id,
        content_type: 'image/png',
        content_length: image.length,
      });
      await request(upload.upload_url, { method: 'PUT', headers: upload.headers, body: image });
      return postJson('/measurements', {
        sensor_id: camera.id,
        sensor_type: 'camera',
        value: image.length,
        unit: 'B',
        location: camera.location,
        measured_at: new Date().toISOString(),
        object_key: upload.object_key,
      });
    },
  };
}
