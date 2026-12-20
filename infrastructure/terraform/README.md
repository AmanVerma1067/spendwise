# SpendWise Terraform Infrastructure (Phase 4 — Track 2 AWS Learning Lab)

> [!CAUTION]
> **Learning & Practice Only:** For live 2–3 user production on a **\$0/month** budget, Phase 4 **Track 1** uses **Option B (Free-Tier Serverless)**: Vercel Hobby + Neon/Supabase Free PostgreSQL + Cloudflare R2/Supabase Storage + Koyeb/Render Free + GitHub Actions Cron (see [`docs/roadmap/phase-4-cloud-devops.md`](../../docs/roadmap/phase-4-cloud-devops.md)).
> **AWS Fargate has NO free tier** and **ALB bills hourly** (~\$25–\$50+/mo if left running). Set a **\$5 AWS Billing Alarm** first and always run `terraform destroy` right after verifying your IaC lab!

This directory holds Infrastructure-as-Code (IaC) definitions for practicing and provisioning SpendWise's AWS architecture in Phase 4 Milestone 4.2B.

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
