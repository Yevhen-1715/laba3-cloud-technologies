import pg from 'pg';

let pool;

// Пул створюється один раз на середовище виконання Lambda і переживає виклики.
// Одне середовище обробляє один виклик за раз, тому більше ніж одне з'єднання не потрібне.
export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? 5432),
      database: process.env.DB_NAME,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      // Сертифікат RDS перевіряється за списком CA з NODE_EXTRA_CA_CERTS (див. terraform/lambda.tf)
      ssl: process.env.DB_SSL === 'disable' ? false : { rejectUnauthorized: true },
      max: 1,
      connectionTimeoutMillis: 5_000,
      query_timeout: 5_000,
    });
    // Без цього обробника розрив неактивного з'єднання завершив би процес
    pool.on('error', (error) => console.error('Неактивне зʼєднання з БД розірвано:', error.message));
  }
  return pool;
}
