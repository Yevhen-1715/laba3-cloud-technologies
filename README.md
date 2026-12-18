# Лабораторна робота 3. Опрацювання даних з IoT-сенсорів (serverless, AWS)

Варіант 24. Емулятор трьох датчиків і камери надсилає вимірювання через HTTP API у чергу SQS.
Функції Lambda обробляють їх і зберігають у PostgreSQL та DynamoDB, а окремий запит повертає історію.

**Публічна адреса приймача:** `https://voavoy5qw7.execute-api.eu-central-1.amazonaws.com/measurements`
(ключ доступу: `terraform -chdir=terraform output -raw api_key`)

```mermaid
flowchart LR
  E[Емулятор] -->|POST /measurements| G[API Gateway]
  G --> I[ingest] --> Q[(SQS)] --> P[processor]
  Q -.->|3 невдалі спроби| D[(DLQ)]
  P --> R[(PostgreSQL)]
  P --> N[(DynamoDB)]
  E -->|знімок за підписаним URL| S[(S3)]
  C[Клієнт] -->|GET history| G --> H[history]
  H --> R
  H --> N
```

Докладно — у [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Що виконано

| Завдання | Де |
|---|---|
| 1. Емулятор | [emulator/](emulator/README.md) |
| 2. Приймання у чергу | [docs/INGEST.md](docs/INGEST.md) |
| 3. Обробка функціями | [docs/PROCESSING.md](docs/PROCESSING.md) |
| 4. Збереження й історія | [docs/DATA.md](docs/DATA.md) |
| 5. Черга недоставлених | [docs/DLQ.md](docs/DLQ.md) |
| 6. Нереляційна база | [docs/NOSQL.md](docs/NOSQL.md) |
| 7. Знімки в S3 | [docs/BLOB.md](docs/BLOB.md) |

Відповіді на теоретичні питання — [docs/THEORY.md](docs/THEORY.md).

## Структура

```
emulator/    емулятор датчиків, Dockerfile
functions/   код функцій: authorizer, ingest, upload-url, processor, history, migrate
terraform/   уся інфраструктура
local/       стенд для перевірки без хмари (не частина розгортання)
docs/        документація
```

## Розгортання

Потрібні Node.js 22+, Terraform 1.5+, AWS CLI і профіль IAM-користувача (`aws configure`).
Бюджет зі сповіщенням налаштовано в лабораторній 1. Команди наведено для PowerShell.

```powershell
cd functions
npm ci
npm test
npm run build
cd ../terraform
Copy-Item terraform.tfvars.example terraform.tfvars   # вказати свій email
terraform init
terraform apply
cd ..
```

Створення RDS триває близько 10 хвилин. Якщо вказано `alert_email`, підтвердьте підписку в листі від AWS.

## Демонстрація

З кореня каталогу роботи:

```powershell
$env:API_URL = terraform -chdir=terraform output -raw api_url
$env:API_KEY = terraform -chdir=terraform output -raw api_key
node emulator/src/index.js
```

У другому терміналі — журнал обробника в реальному часі. Перші два рядки потрібні, щоб кирилиця в PowerShell не перетворювалась на знаки питання:

```powershell
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONUTF8 = '1'
aws logs tail /aws/lambda/iot-lab3-v24-processor --follow --region eu-central-1
```

Наповнення бази (кількість рядків за датчиками):

```powershell
aws lambda invoke --function-name iot-lab3-v24-migrate --region eu-central-1 out.json
Get-Content out.json
```

Історія (у терміналі, де задано `API_URL` і `API_KEY`):

```powershell
$h = @{ 'x-api-key' = $env:API_KEY }
Invoke-RestMethod "$env:API_URL/sensors/temp-24/history?limit=5" -Headers $h
Invoke-RestMethod "$env:API_URL/sensors/temp-24/history?limit=5&source=nosql" -Headers $h
Invoke-RestMethod "$env:API_URL/sensors/cam-24/history?limit=1" -Headers $h
```

Черга недоставлених: `node emulator/src/send-invalid.js`, далі за [docs/DLQ.md](docs/DLQ.md).

## Видалення

```powershell
terraform -chdir=terraform destroy
```

Мережеві інтерфейси функцій у VPC AWS звільняє не одразу, тому видалення може тривати кілька десятків хвилин.
Щогодини коштує лише RDS; NAT Gateway і RDS Proxy не використовуються.

## Перевірка без хмари

```powershell
docker compose -f local/compose.yaml up -d
cd functions; npm ci; npm run build; node ../local/gateway.mjs
```

Шлюз на `http://localhost:8080` (ключ `local-key`) викликає ті самі зібрані функції,
а SQS, DynamoDB і S3 замінює moto. Підписи URL, IAM і мережу цей стенд не перевіряє.
