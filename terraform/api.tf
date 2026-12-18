locals {
  routes = {
    "POST /measurements"               = "ingest"
    "POST /uploads"                    = "upload-url"
    "GET /sensors/{sensor_id}/history" = "history"
  }
}

resource "aws_apigatewayv2_api" "main" {
  name          = var.project_name
  protocol_type = "HTTP"
}

# Без заголовка x-api-key шлюз відповідає 401 сам, не викликаючи функцію.
# Рішення авторизатора кешується на 5 хвилин, тож він не запускається на кожне вимірювання.
resource "aws_apigatewayv2_authorizer" "api_key" {
  api_id                            = aws_apigatewayv2_api.main.id
  name                              = "api-key"
  authorizer_type                   = "REQUEST"
  authorizer_uri                    = aws_lambda_function.this["authorizer"].invoke_arn
  authorizer_payload_format_version = "2.0"
  enable_simple_responses           = true
  identity_sources                  = ["$request.header.x-api-key"]
  authorizer_result_ttl_in_seconds  = 300
}

resource "aws_apigatewayv2_integration" "function" {
  for_each               = toset(values(local.routes))
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.this[each.key].invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "this" {
  for_each           = local.routes
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = each.key
  target             = "integrations/${aws_apigatewayv2_integration.function[each.value].id}"
  authorization_type = "CUSTOM"
  authorizer_id      = aws_apigatewayv2_authorizer.api_key.id
}

resource "aws_lambda_permission" "api" {
  for_each      = toset(concat(values(local.routes), ["authorizer"]))
  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.this[each.key].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = "$default"
  auto_deploy = true

  # Три датчики по 20 мс дають до 150 запитів за секунду
  default_route_settings {
    throttling_rate_limit  = 200
    throttling_burst_limit = 200
  }

  # Історія читає базу, тому її обмежено сильніше: кожне паралельне виконання — це з'єднання
  route_settings {
    route_key              = "GET /sensors/{sensor_id}/history"
    throttling_rate_limit  = 5
    throttling_burst_limit = 10
  }

  depends_on = [aws_apigatewayv2_route.this]
}
