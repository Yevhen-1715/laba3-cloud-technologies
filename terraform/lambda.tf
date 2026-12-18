resource "random_password" "api_key" {
  length  = 40
  special = false
}

locals {
  db_env = {
    DB_HOST     = aws_db_instance.main.address
    DB_PORT     = tostring(aws_db_instance.main.port)
    DB_NAME     = aws_db_instance.main.db_name
    DB_USER     = aws_db_instance.main.username
    DB_PASSWORD = random_password.db.result
    # Починаючи з Node.js 20 Lambda не підключає CA Amazon сама, а ними підписано сертифікат RDS
    NODE_EXTRA_CA_CERTS = "/var/runtime/ca-cert.pem"
  }
  images_arn = "${aws_s3_bucket.images.arn}/camera/*"

  # Кожна функція має власну роль, у якій дозволено лише те, що вона справді робить
  functions = {
    authorizer = {
      vpc         = false
      timeout     = 5
      env         = { API_KEY = random_password.api_key.result }
      permissions = []
    }
    ingest = {
      vpc     = false
      timeout = 10
      env     = { QUEUE_URL = aws_sqs_queue.measurements.url }
      permissions = [
        { actions = ["sqs:SendMessage"], resource = aws_sqs_queue.measurements.arn },
      ]
    }
    upload-url = {
      vpc     = false
      timeout = 10
      env     = { BUCKET_NAME = aws_s3_bucket.images.id }
      permissions = [
        { actions = ["s3:PutObject"], resource = local.images_arn },
      ]
    }
    processor = {
      vpc     = true
      timeout = local.processor_timeout
      env = merge(local.db_env, {
        RAW_TABLE   = aws_dynamodb_table.raw.name
        BUCKET_NAME = aws_s3_bucket.images.id
      })
      permissions = [
        {
          actions  = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
          resource = aws_sqs_queue.measurements.arn
        },
        { actions = ["dynamodb:BatchWriteItem"], resource = aws_dynamodb_table.raw.arn },
        { actions = ["s3:GetObject"], resource = local.images_arn },
      ]
    }
    history = {
      vpc     = true
      timeout = 10
      env = merge(local.db_env, {
        RAW_TABLE   = aws_dynamodb_table.raw.name
        BUCKET_NAME = aws_s3_bucket.images.id
      })
      permissions = [
        { actions = ["dynamodb:Query"], resource = aws_dynamodb_table.raw.arn },
        { actions = ["s3:GetObject"], resource = local.images_arn },
      ]
    }
    migrate = {
      vpc         = true
      timeout     = 30
      env         = local.db_env
      permissions = []
    }
  }
}

# Перед apply потрібно зібрати функції: npm ci && npm run build у каталозі functions/
data "archive_file" "function" {
  for_each    = local.functions
  type        = "zip"
  source_dir  = "${path.module}/../functions/dist/${each.key}"
  output_path = "${path.module}/build/${each.key}.zip"
}

resource "aws_iam_role" "function" {
  for_each = local.functions
  name     = "${var.project_name}-${each.key}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

# Запис журналів, а для функцій у VPC — ще й керування мережевими інтерфейсами
resource "aws_iam_role_policy_attachment" "base" {
  for_each = local.functions
  role     = aws_iam_role.function[each.key].name
  policy_arn = format("arn:aws:iam::aws:policy/service-role/%s",
    each.value.vpc ? "AWSLambdaVPCAccessExecutionRole" : "AWSLambdaBasicExecutionRole"
  )
}

resource "aws_iam_role_policy" "function" {
  for_each = { for name, f in local.functions : name => f if length(f.permissions) > 0 }
  name     = "access"
  role     = aws_iam_role.function[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [for p in each.value.permissions : {
      Effect   = "Allow"
      Action   = p.actions
      Resource = p.resource
    }]
  })
}

resource "aws_cloudwatch_log_group" "function" {
  for_each          = local.functions
  name              = "/aws/lambda/${var.project_name}-${each.key}"
  retention_in_days = 7
}

resource "aws_lambda_function" "this" {
  for_each         = local.functions
  function_name    = "${var.project_name}-${each.key}"
  role             = aws_iam_role.function[each.key].arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.function[each.key].output_path
  source_code_hash = data.archive_file.function[each.key].output_base64sha256
  memory_size      = 256
  timeout          = each.value.timeout

  environment {
    variables = each.value.env
  }

  dynamic "vpc_config" {
    for_each = each.value.vpc ? [1] : []
    content {
      subnet_ids         = aws_subnet.private[*].id
      security_group_ids = [aws_security_group.lambda.id]
    }
  }

  depends_on = [
    aws_iam_role_policy_attachment.base,
    aws_iam_role_policy.function,
    aws_cloudwatch_log_group.function,
  ]
}

# Створення таблиці: база недоступна з інтернету, тому SQL виконує функція у VPC
resource "aws_lambda_invocation" "migrate" {
  function_name = aws_lambda_function.this["migrate"].function_name
  input         = jsonencode({})

  triggers = {
    schema = filesha256("${path.module}/../functions/src/migrate/schema.mjs")
    db     = aws_db_instance.main.resource_id
  }

  depends_on = [
    aws_vpc_security_group_egress_rule.lambda_to_db,
    aws_vpc_security_group_ingress_rule.db_from_lambda,
  ]
}
