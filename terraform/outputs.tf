output "api_url" {
  description = "Базова адреса API (API_URL для емулятора)"
  value       = aws_apigatewayv2_api.main.api_endpoint
}

output "ingest_url" {
  description = "Публічна адреса приймача"
  value       = "${aws_apigatewayv2_api.main.api_endpoint}/measurements"
}

output "api_key" {
  description = "Ключ доступу: terraform output -raw api_key"
  value       = random_password.api_key.result
  sensitive   = true
}

output "queue_url" {
  value = aws_sqs_queue.measurements.url
}

output "dlq_url" {
  value = aws_sqs_queue.dlq.url
}

output "raw_table" {
  value = aws_dynamodb_table.raw.name
}

output "images_bucket" {
  value = aws_s3_bucket.images.id
}

output "processor_log_group" {
  value = aws_cloudwatch_log_group.function["processor"].name
}
