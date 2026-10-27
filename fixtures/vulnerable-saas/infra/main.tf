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
