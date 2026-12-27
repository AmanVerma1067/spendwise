import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

interface BucketEntry {
  count: number;
  resetAt: number;
}

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, BucketEntry>();
  private readonly windowMs = 60_000;
  private readonly maxRequests = 20;
  private readonly maxBuckets = 5_000;

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const ip = request.ip || request.socket.remoteAddress || 'unknown';
    const key = `${ip}:${request.path}`;
    const now = Date.now();

    if (this.buckets.size >= this.maxBuckets) {
      this.prune(now);
    }

    const current = this.buckets.get(key);
    if (!current || current.resetAt <= now) {
      if (this.buckets.size >= this.maxBuckets) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.buckets.delete(oldestKey);
        }
      }
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }

    if (current.count >= this.maxRequests) {
      throw new HttpException(
        'Too many authentication requests, please try again shortly',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    current.count += 1;
    return true;
  }

  private prune(now: number): void {
    for (const [k, entry] of this.buckets.entries()) {
      if (entry.resetAt <= now) {
        this.buckets.delete(k);
      }
    }
  }
}
