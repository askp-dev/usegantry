provider "aws" {
  region = "us-east-1"
}

# OPS-11 + IAC-04: no automated backups, unencrypted storage
resource "aws_db_instance" "main" {
  identifier              = "vibe-saas-prod"
  engine                  = "postgres"
  instance_class          = "db.t3.micro"
  allocated_storage       = 20
  username                = "app"
  password                = var.db_password
  backup_retention_period = 0
  storage_encrypted       = false
  skip_final_snapshot     = true
}

variable "db_password" {
  type      = string
  sensitive = true
}

# IAC-03: wildcard trust (any AWS principal can assume) + admin-everything policy.
resource "aws_iam_role" "worker" {
  name = "vibe-worker"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "*" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "worker_admin" {
  name = "vibe-worker-admin"
  role = aws_iam_role.worker.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "*"
      Resource = "*"
    }]
  })
}
