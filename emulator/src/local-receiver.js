// Локальний приймач для перевірки емулятора без хмари (завдання 1).
// Камеру не підтримує: запускайте емулятор із CAMERA_ENABLED=false.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 8080);
const apiKey = process.env.API_KEY ?? 'local-key';
let received = 0;

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const reply = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  if (req.headers['x-api-key'] !== apiKey) return reply(403, { message: 'Forbidden' });
  if (req.method !== 'POST' || req.url !== '/measurements') return reply(404, { message: 'Not Found' });

  const body = Buffer.concat(chunks).toString();
  received++;
  if (received % 50 === 1) console.log(`#${received} ${body}`);
  reply(202, { message_id: randomUUID() });
}).listen(port, () => console.log(`Локальний приймач: http://localhost:${port}`));
