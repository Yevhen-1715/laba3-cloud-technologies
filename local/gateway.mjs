// Локальна заміна API Gateway і тригера SQS: викликає ті самі зібрані функції з functions/dist.
//   docker compose -f local/compose.yaml up -d
//   cd functions && npm ci && npm run build && node ../local/gateway.mjs
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const ENDPOINT = 'http://localhost:55000';
const API_KEY = 'local-key';
const VISIBILITY_TIMEOUT = process.env.VISIBILITY_TIMEOUT ?? '5'; // у хмарі 61 с

Object.assign(process.env, {
  AWS_REGION: 'eu-central-1', AWS_ENDPOINT_URL: ENDPOINT,
  AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test',
  S3_FORCE_PATH_STYLE: 'true', BUCKET_NAME: 'images', RAW_TABLE: 'raw', API_KEY,
  DB_HOST: 'localhost', DB_PORT: '55432', DB_NAME: 'telemetry',
  DB_USER: 'telemetry', DB_PASSWORD: 'local', DB_SSL: 'disable',
});

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const sqsLib = require('@aws-sdk/client-sqs');
const dynamoLib = require('@aws-sdk/client-dynamodb');
const s3Lib = require('@aws-sdk/client-s3');
const sqs = new sqsLib.SQSClient({});

async function createResources() {
  await fetch(`${ENDPOINT}/moto-api/reset`, { method: 'POST' });
  const dlq = await sqs.send(new sqsLib.CreateQueueCommand({ QueueName: 'dlq' }));
  const main = await sqs.send(new sqsLib.CreateQueueCommand({
    QueueName: 'measurements',
    Attributes: {
      VisibilityTimeout: VISIBILITY_TIMEOUT,
      RedrivePolicy: JSON.stringify({
        deadLetterTargetArn: 'arn:aws:sqs:eu-central-1:123456789012:dlq', maxReceiveCount: 3,
      }),
    },
  }));
  await new dynamoLib.DynamoDBClient({}).send(new dynamoLib.CreateTableCommand({
    TableName: 'raw', BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: ['sensor_id', 'measured_at'].map((AttributeName) => ({ AttributeName, AttributeType: 'S' })),
    KeySchema: [{ AttributeName: 'sensor_id', KeyType: 'HASH' }, { AttributeName: 'measured_at', KeyType: 'RANGE' }],
  }));
  await new s3Lib.S3Client({ forcePathStyle: true }).send(new s3Lib.CreateBucketCommand({
    Bucket: 'images', CreateBucketConfiguration: { LocationConstraint: 'eu-central-1' },
  }));
  return { queueUrl: main.QueueUrl, dlqUrl: dlq.QueueUrl };
}

const { queueUrl, dlqUrl } = await createResources();
process.env.QUEUE_URL = queueUrl;
const fn = Object.fromEntries(
  ['authorizer', 'ingest', 'upload-url', 'history', 'processor', 'migrate']
    .map((name) => [name, require(`./dist/${name}/index.js`).handler]),
);
console.log('migrate:', await fn.migrate());

function route(method, path) {
  if (method === 'POST' && path === '/measurements') return { name: 'ingest' };
  if (method === 'POST' && path === '/uploads') return { name: 'upload-url' };
  const history = method === 'GET' && path.match(/^\/sensors\/([^/]+)\/history$/);
  return history ? { name: 'history', sensor_id: decodeURIComponent(history[1]) } : null;
}

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const reply = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body);
  };
  const url = new URL(req.url, 'http://localhost');
  const target = route(req.method, url.pathname);
  if (!target) return reply(404, '{"message":"Not Found"}');
  if (!req.headers['x-api-key']) return reply(401, '{"message":"Unauthorized"}');
  if (!(await fn.authorizer({ headers: req.headers })).isAuthorized) return reply(403, '{"message":"Forbidden"}');

  const result = await fn[target.name]({
    headers: req.headers,
    body: Buffer.concat(chunks).toString(),
    pathParameters: { sensor_id: target.sensor_id },
    queryStringParameters: url.search ? Object.fromEntries(url.searchParams) : undefined,
  });
  reply(result.statusCode, result.body);
}).listen(8080, () => console.log(`API_URL=http://localhost:8080 API_KEY=${API_KEY}\nDLQ: ${dlqUrl}`));

// Тригер: один «виконавець» читає чергу пакетами і видаляє лише успішно оброблені повідомлення
for (;;) {
  const { Messages = [] } = await sqs.send(new sqsLib.ReceiveMessageCommand({
    QueueUrl: queueUrl, MaxNumberOfMessages: 10, WaitTimeSeconds: 1, AttributeNames: ['All'],
  }));
  if (!Messages.length) continue;
  try {
    const { batchItemFailures } = await fn.processor({
      Records: Messages.map((m) => ({ messageId: m.MessageId, body: m.Body, attributes: m.Attributes })),
    });
    const failed = new Set(batchItemFailures.map((f) => f.itemIdentifier));
    const done = Messages.filter((m) => !failed.has(m.MessageId));
    if (done.length) {
      await sqs.send(new sqsLib.DeleteMessageBatchCommand({
        QueueUrl: queueUrl, Entries: done.map((m, i) => ({ Id: String(i), ReceiptHandle: m.ReceiptHandle })),
      }));
    }
  } catch (error) {
    console.error('processor:', error); // як і в хмарі, весь пакет повернеться в чергу
  }
}
