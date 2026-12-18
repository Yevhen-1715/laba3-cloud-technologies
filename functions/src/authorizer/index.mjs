import { createHash, timingSafeEqual } from 'node:crypto';

const sha256 = (text) => createHash('sha256').update(text).digest();

// Лямбда-авторизатор HTTP API. Запит без заголовка x-api-key шлюз відхиляє сам (401),
// з неправильним ключем — після відповіді isAuthorized: false (403).
export async function handler(event) {
  const provided = event.headers?.['x-api-key'] ?? '';
  // Хеші мають однакову довжину, а порівняння за сталий час не видає, скільки символів збіглося
  return { isAuthorized: timingSafeEqual(sha256(provided), sha256(process.env.API_KEY)) };
}
