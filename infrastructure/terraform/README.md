# SpendWise Terraform Infrastructure (Phase 4)

This directory holds Infrastructure-as-Code (IaC) definitions for provisioning SpendWise in AWS during Phase 4.

## Planned Layout

```text
infrastructure/terraform/
├── README.md
├── modules/
│   ├── vpc/           # VPC, private/public subnets, NAT/endpoints
│   ├── rds-postgres/  # PostgreSQL 18 + pgvector, automated backups, KMS encryption
│   ├── redis/         # ElastiCache Redis for BullMQ
│   ├── s3-vault/      # Private S3 bucket for documents + raw statements (SSE-KMS, lifecycle rules)
│   └── ecs-cluster/   # ECS Fargate services (web, api, workers, ai) + ALB + ACM TLS
└── environments/
    ├── staging/
    └── prod/
```

## Guardrails
- Remote state (`S3` + state locking) must be configured before applying outside local experiments.
- Never commit `*.tfstate`, `*.tfvars` containing secrets, or `.terraform/` directories.
