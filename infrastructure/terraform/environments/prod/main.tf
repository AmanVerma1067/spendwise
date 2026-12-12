terraform {
  required_version = ">= 1.9.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

# Phase 4 Milestone 2 will wire VPC, RDS PostgreSQL 18, ElastiCache Redis,
# Private S3 Document Vault, and ECS Fargate modules here.
