locals {
  processor_timeout = 10
}

resource "aws_sqs_queue" "dlq" {
  name                      = "${var.project_name}-measurements-dlq"
  message_retention_seconds = 14 * 24 * 3600 # максимум: час на розбір
}

resource "aws_sqs_queue" "measurements" {
  name                      = "${var.project_name}-measurements"
  message_retention_seconds = 24 * 3600
  receive_wait_time_seconds = 20

  # Рекомендація AWS — щонайменше 6 тайм-аутів функції плюс вікно накопичення пакета,
  # щоб повідомлення не стало видимим іншому обробнику, поки його ще обробляють
  visibility_timeout_seconds = 6 * local.processor_timeout + 1

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq.arn
    maxReceiveCount     = var.max_receive_count
  })
}

resource "aws_lambda_event_source_mapping" "processor" {
  event_source_arn                   = aws_sqs_queue.measurements.arn
  function_name                      = aws_lambda_function.this["processor"].arn
  batch_size                         = 25
  maximum_batching_window_in_seconds = 1
  function_response_types            = ["ReportBatchItemFailures"]

  scaling_config {
    maximum_concurrency = var.processor_max_concurrency
  }

  # Обробка починається лише після створення таблиці
  depends_on = [aws_lambda_invocation.migrate]
}

# Сповіщення: у DLQ щось потрапило
resource "aws_sns_topic" "alerts" {
  name = "${var.project_name}-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alert_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_metric_alarm" "dlq_not_empty" {
  alarm_name          = "${var.project_name}-dlq-not-empty"
  alarm_description   = "У черзі недоставлених є повідомлення, див. docs/DLQ.md"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.dlq.name }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
