variable "aws_region" {
  description = "Регіон AWS"
  type        = string
  default     = "eu-central-1"
}

variable "project_name" {
  description = "Префікс назв ресурсів"
  type        = string
  default     = "iot-lab3-v24"
}

variable "alert_email" {
  description = "Email для сповіщення про повідомлення в DLQ. Порожній рядок — без сповіщень"
  type        = string
  default     = ""
}

variable "max_receive_count" {
  description = "Скільки разів SQS доставляє повідомлення, перш ніж перемістити його в DLQ"
  type        = number
  default     = 3
}

variable "processor_max_concurrency" {
  description = "Максимум одночасних виконань обробника, тобто і його з'єднань до бази (мінімум AWS — 2)"
  type        = number
  default     = 2
}
