# SpendWise Terraform Infrastructure (Optional Paid AWS Upgrade)

> [!NOTE]
> For small deployments (2–3 users) on a **\$0/month** budget, Phase 4 targets **Option B (Free-Tier Serverless)**: Vercel Hobby + Neon/Supabase Free PostgreSQL + Cloudflare R2/Supabase Storage + Koyeb/Render Free + GitHub Actions Cron. Keep this Terraform directory as an optional future scale-up path if you later move to dedicated paid AWS infrastructure.

This directory holds Infrastructure-as-Code (IaC) definitions for provisioning SpendWise in AWS.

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
