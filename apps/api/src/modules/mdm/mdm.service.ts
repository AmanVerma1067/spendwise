import { canonicalJsonStringify } from '../../common/utils/uuid.util';
import { sha256Hex } from '../auth/crypto.util';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MerchantReviewStatus as Status,
  type MerchantDto,
  type MerchantAliasDto,
  type MerchantDirectory,
  type MergeMerchantDto,
  type MergePreviewDto,
  type ReviewAliasDto,
  type UpdateMerchantDto,
} from '@spendwise/shared';
import { and, asc, desc, eq, inArray, isNull, isNotNull, ne, sql, count } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service';
import {
  categories,
  merchants as m,
  merchantAliases as a,
  merchantAudit as audit,
  staging,
  transactions as t,
} from '../../database/schema';
import type { DbTransaction } from '../ledger/ledger.service';
import { decide, normalizeMerchantDescriptor } from './matching';

type Master = typeof m.$inferSelect;
type Alias = typeof a.$inferSelect;
function merchant({ userId, status, ...row }: Master): MerchantDto {
  return { ...row, status: status as Status };
}
const owned = (user: string, id: string) => and(eq(m.userId, user), eq(m.id, id));
const aliasOwned = (user: string, id: string) => and(eq(a.userId, user), eq(a.id, id));

/** Serialize alias creation and reference changes for this tenant, including ledger writers. */
export async function lockDirectory(tx: DbTransaction, user: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('merchant:' || ${user}::uuid::text, 0))`,
  );
  await tx.execute(sql`set local pg_trgm.similarity_threshold = 0.55`);
}

async function active(tx: DbTransaction, user: string, ids: string[]) {
  const rows = await tx
    .select()
    .from(m)
    .where(and(eq(m.userId, user), inArray(m.id, ids)))
    .orderBy(asc(m.id))
    .for('update');
  if (rows.length !== ids.length) throw new NotFoundException('Merchant not found');
  if (rows.some((r) => r.status === Status.MERGED))
    throw new ConflictException('Merchant already merged');
  return rows;
}

async function rank(tx: DbTransaction, user: string, normalized: string, exclude?: string | null) {
  // The % operator can use the GIN index. Group aliases before limiting to three shops.
  const score = sql<number>`max(similarity(${a.normalized},${normalized}))`.mapWith(Number);
  return tx
    .select({ id: m.id, name: m.name, score })
    .from(a)
    .innerJoin(m, and(eq(m.userId, user), eq(m.id, a.merchantId)))
    .where(
      and(
        eq(a.userId, user),
        ne(m.status, Status.MERGED),
        exclude ? ne(m.id, exclude) : undefined,
        sql`${a.normalized} % ${normalized}`,
      ),
    )
    .groupBy(m.id, m.name)
    .orderBy(desc(score), asc(m.id))
    .limit(3);
}

async function describe(tx: DbTransaction, user: string, row: Alias): Promise<MerchantAliasDto> {
  const { userId, status, ...fields } = row;
  return {
    ...fields,
    status: status as Status,
    candidates:
      status === Status.NEEDS_REVIEW ? await rank(tx, user, row.normalized, row.merchantId) : [],
  };
}

async function applyAlias(tx: DbTransaction, user: string, alias: Alias) {
  const where = and(eq(t.userId, user), eq(t.merchantAliasId, alias.id));
  await tx.update(t).set({ merchantId: alias.merchantId }).where(where);
  await tx
    .update(staging)
    .set({ merchantId: alias.merchantId })
    .where(
      and(
        eq(staging.userId, user),
        inArray(staging.transactionId, tx.select({ id: t.id }).from(t).where(where)),
      ),
    );
}

@Injectable()
export class MdmService {
  constructor(private readonly db: DatabaseService) {}
  private run<T>(user: string, work: (tx: DbTransaction) => Promise<T>) {
    return this.db.db.transaction(async (tx) => {
      await lockDirectory(tx, user);
      return work(tx);
    });
  }

  // Caller holds the directory lock. Repeated observations reuse the persisted decision.
  static async assign(tx: DbTransaction, user: string, raw: string): Promise<Alias | null> {
    const normalized = normalizeMerchantDescriptor(raw);
    if (!normalized) return null;
    const [existing] = await tx
      .select()
      .from(a)
      .where(and(eq(a.userId, user), eq(a.normalized, normalized)));
    if (existing) return existing;
    const candidates = await rank(tx, user, normalized);
    const choice = decide(candidates.map((c) => c.score));
    let merchantId: string | null = null;
    if (choice === 'PROPOSE') {
      const [proposal] = await tx
        .insert(m)
        .values({ userId: user, name: normalized.slice(0, 160), trustRank: 0 })
        .returning();
      merchantId = proposal!.id;
    } else if (choice === 'AUTO_MATCHED') merchantId = candidates[0]!.id;
    const [alias] = await tx
      .insert(a)
      .values({
        userId: user,
        normalized,
        raw,
        merchantId,
        status: choice === 'AUTO_MATCHED' ? Status.AUTO_MATCHED : Status.NEEDS_REVIEW,
      })
      .returning();
    return alias!;
  }

  static async defaults(tx: DbTransaction, user: string, alias: Alias | null) {
    if (!alias?.merchantId || alias.status !== Status.CONFIRMED) return null;
    const [row] = await tx
      .select({ id: categories.id })
      .from(m)
      .innerJoin(
        categories,
        and(
          eq(categories.userId, user),
          eq(categories.kind, 'EXPENSE'),
          eq(categories.id, m.defaultCategoryId),
        ),
      )
      .where(owned(user, alias.merchantId));
    return row?.id ?? null;
  }
  resolveOrSuggest(user: string, raw: string) {
    return this.run(user, async (tx) => {
      const row = await MdmService.assign(tx, user, raw);
      if (!row) throw new BadRequestException('No merchant name remains after normalization');
      return describe(tx, user, row);
    });
  }
  directory(user: string): Promise<MerchantDirectory> {
    return this.run(user, async (tx) => {
      const merchants = await tx
        .select()
        .from(m)
        .where(and(eq(m.userId, user), ne(m.status, Status.MERGED)))
        .orderBy(asc(m.name), asc(m.id));
      const aliases = await tx
        .select()
        .from(a)
        .where(eq(a.userId, user))
        .orderBy(asc(a.normalized));
      const history = await tx
        .select()
        .from(audit)
        .where(eq(audit.userId, user))
        .orderBy(desc(audit.createdAt), desc(audit.id))
        .limit(50);
      // Rank all unresolved aliases in a single round trip. Only the three
      // strongest distinct merchants per descriptor cross the database boundary.
      const scores = await tx.execute<{
        alias_id: string;
        id: string;
        name: string;
        score: number;
      }>(sql`
     select pending.id as alias_id, ranked.* from merchant_aliases pending
     cross join lateral (
       select shop.id,shop.name,max(similarity(candidate.alias_normalized,pending.alias_normalized)) as score
       from merchant_aliases candidate
       join merchant_master shop on shop.id=candidate.merchant_id and shop.user_id=${user}
       where candidate.user_id=${user} and shop.status <> 'MERGED'
         and shop.id is distinct from pending.merchant_id
         and candidate.alias_normalized % pending.alias_normalized
       group by shop.id,shop.name order by score desc, shop.id limit 3
     ) ranked
     where pending.user_id=${user} and pending.status='NEEDS_REVIEW'
     order by pending.id,ranked.score desc,ranked.id`);
      const ranked = new Map<string, MerchantAliasDto['candidates']>();
      for (const { alias_id, id, name, score } of scores.rows) {
        const group = ranked.get(alias_id) ?? [];
        group.push({ id, name, score: Number(score) });
        ranked.set(alias_id, group);
      }
      const items: MerchantAliasDto[] = aliases.map(({ userId, status, ...fields }) => ({
        ...fields,
        status: status as Status,
        candidates: ranked.get(fields.id) ?? [],
      }));
      return {
        merchants: merchants.map(merchant),
        aliases: items,
        history: history.map(({ userId, createdAt, ...rest }) => ({
          ...rest,
          createdAt: createdAt.toISOString(),
        })),
      };
    });
  }
  scan(user: string) {
    return this.run(user, async (tx) => {
      const missing = and(
        eq(t.userId, user),
        eq(t.transactionType, 'EXPENSE'),
        isNotNull(t.merchantRaw),
        isNull(t.merchantAliasId),
        isNull(t.merchantId),
      );
      const groups = await tx
        .selectDistinct({ raw: t.merchantRaw })
        .from(t)
        .where(missing)
        .orderBy(asc(t.merchantRaw));
      let indexed = 0;
      for (const { raw } of groups) {
        if (!raw) continue;
        const alias = await MdmService.assign(tx, user, raw);
        if (!alias) continue;
        const updated = await tx
          .update(t)
          .set({ merchantAliasId: alias.id, merchantId: alias.merchantId })
          .where(and(missing, eq(t.merchantRaw, raw)))
          .returning({ id: t.id });
        indexed += updated.length;
        await applyAlias(tx, user, alias);
      }
      return { indexed };
    });
  }
  review(user: string, id: string, body: ReviewAliasDto) {
    return this.run(user, async (tx) => {
      const [prior] = await tx.select().from(a).where(aliasOwned(user, id)).for('update');
      if (!prior) throw new NotFoundException('Alias not found');
      let targetId: string;
      if ('merchantId' in body) {
        await active(tx, user, [body.merchantId]);
        targetId = body.merchantId;
        await tx
          .update(m)
          .set({ trustRank: 1, status: Status.CONFIRMED })
          .where(owned(user, targetId));
      } else {
        const [created] = await tx
          .insert(m)
          .values({ name: body.newName, userId: user, trustRank: 1, status: Status.CONFIRMED })
          .returning();
        targetId = created!.id;
      }
      const [saved] = await tx
        .update(a)
        .set({ merchantId: targetId, status: Status.CONFIRMED })
        .where(aliasOwned(user, id))
        .returning();
      await applyAlias(tx, user, saved!);
      // Retire an abandoned single-alias provisional record, preserving its identity.
      if (prior.merchantId && prior.merchantId !== targetId) {
        const [other] = await tx
          .select({ id: a.id })
          .from(a)
          .where(and(eq(a.userId, user), eq(a.merchantId, prior.merchantId)))
          .limit(1);
        if (!other)
          await tx
            .update(m)
            .set({ status: Status.MERGED, mergedIntoId: targetId })
            .where(and(owned(user, prior.merchantId), eq(m.trustRank, 0)));
      }
      await tx.insert(audit).values({
        userId: user,
        action: 'REVIEW',
        targetId,
        sourceId: prior.merchantId,
        rule: 'User selected alias owner',
        before: { alias: prior },
      });
      return describe(tx, user, saved!);
    });
  }
  update(user: string, id: string, body: UpdateMerchantDto) {
    return this.run(user, async (tx) => {
      const [prior] = await active(tx, user, [id]);
      if (body.defaultCategoryId) {
        const [category] = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(
            and(
              eq(categories.userId, user),
              eq(categories.id, body.defaultCategoryId),
              eq(categories.kind, 'EXPENSE'),
            ),
          );
        if (!category) throw new NotFoundException('Expense category not found');
      }
      const [saved] = await tx
        .update(m)
        .set({ ...body, trustRank: 1, status: Status.CONFIRMED })
        .where(owned(user, id))
        .returning();
      await tx.insert(audit).values({
        userId: user,
        action: 'EDIT',
        targetId: id,
        rule: 'User edited merchant',
        before: { merchant: merchant(prior!) },
      });
      return merchant(saved!);
    });
  }
  merge(user: string, body: MergeMerchantDto, preview = false): Promise<MergePreviewDto> {
    return this.run(user, async (tx) => {
      const { sourceId, targetId, overrideName } = body;
      if (sourceId.toLowerCase() === targetId.toLowerCase())
        throw new BadRequestException('Choose distinct merchants');
      const pair = await active(tx, user, [sourceId, targetId]);
      const source = merchant(pair.find((r) => r.id === sourceId)!);
      const target = merchant(pair.find((r) => r.id === targetId)!);
      const sourceWins = source.trustRank > target.trustRank;
      const name = overrideName ?? (sourceWins ? source : target).name;
      const defaultCategoryId = target.defaultCategoryId ?? source.defaultCategoryId;
      const rule =
        (overrideName
          ? 'Explicit override'
          : sourceWins
            ? 'Higher source trust'
            : 'Target trust or tie') +
        ' / ' +
        (target.defaultCategoryId
          ? 'target category'
          : source.defaultCategoryId
            ? 'source category'
            : 'uncategorized');
      const aliasesWhere = and(eq(a.userId, user), eq(a.merchantId, sourceId));
      const txWhere = and(eq(t.userId, user), eq(t.merchantId, sourceId));
      const stageWhere = and(eq(staging.userId, user), eq(staging.merchantId, sourceId));
      const aliases = await tx.select().from(a).where(aliasesWhere).orderBy(asc(a.id));
      const [payments] = await tx.select({ n: count() }).from(t).where(txWhere);
      const [staged] = await tx.select({ n: count() }).from(staging).where(stageWhere);
      const outcome = {
        source,
        target,
        name,
        defaultCategoryId,
        rule,
        aliases: aliases.length,
        transactions: payments!.n,
        stagedRows: staged!.n,
      };
      const previewDigest = sha256Hex(canonicalJsonStringify({ outcome, aliases }));
      const plan = { ...outcome, previewDigest };
      if (preview) return plan;
      if (body.previewDigest && body.previewDigest !== previewDigest)
        throw new ConflictException('Merchant data changed. Preview the merge again.');
      await tx
        .update(a)
        .set({ merchantId: targetId, status: Status.CONFIRMED })
        .where(aliasesWhere);
      await tx.update(t).set({ merchantId: targetId }).where(txWhere);
      await tx.update(staging).set({ merchantId: targetId }).where(stageWhere);
      await tx
        .update(m)
        .set({ name, defaultCategoryId, trustRank: 1, status: Status.CONFIRMED })
        .where(owned(user, targetId));
      await tx
        .update(m)
        .set({ status: Status.MERGED, mergedIntoId: targetId })
        .where(owned(user, sourceId));
      await tx.insert(audit).values({
        userId: user,
        sourceId,
        targetId,
        action: 'MERGE',
        rule,
        before: {
          source,
          target,
          aliases,
          transactions: plan.transactions,
          stagedRows: plan.stagedRows,
          selectedName: name,
          selectedCategoryId: defaultCategoryId,
        },
      });
      return plan;
    });
  }
}
