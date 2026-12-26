import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type CategoryDto, CategoryKind, type CreateCategoryDto } from '@spendwise/shared';
import { and, asc, eq } from 'drizzle-orm';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { extractPgErrorCode } from '../../common/utils/pg-error.util';
import { DatabaseService } from '../../database/database.service';
import { categories } from '../../database/schema';

const STARTER_CATEGORIES: Array<{
  name: string;
  kind: CategoryKind;
  isEssential: boolean;
  icon: string;
}> = [
  { name: 'Salary', kind: CategoryKind.INCOME, isEssential: false, icon: 'briefcase' },
  { name: 'Stipend / Freelance', kind: CategoryKind.INCOME, isEssential: false, icon: 'sparkles' },
  { name: 'Rent & Utilities', kind: CategoryKind.EXPENSE, isEssential: true, icon: 'home' },
  { name: 'Groceries', kind: CategoryKind.EXPENSE, isEssential: true, icon: 'shopping-basket' },
  { name: 'Dining & Coffee', kind: CategoryKind.EXPENSE, isEssential: false, icon: 'coffee' },
  { name: 'Transit', kind: CategoryKind.EXPENSE, isEssential: true, icon: 'train' },
  { name: 'Health', kind: CategoryKind.EXPENSE, isEssential: true, icon: 'heart-pulse' },
  { name: 'Shopping', kind: CategoryKind.EXPENSE, isEssential: false, icon: 'bag' },
  { name: 'Subscriptions', kind: CategoryKind.EXPENSE, isEssential: false, icon: 'repeat' },
];

@Injectable()
export class CategoriesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async create(userId: string, dto: CreateCategoryDto): Promise<CategoryDto> {
    const budgetLimit = dto.monthlyBudgetLimit
      ? formatMinorToMoney(parseMoneyToMinor(dto.monthlyBudgetLimit))
      : null;

    try {
      const [created] = await this.databaseService.db
        .insert(categories)
        .values({
          userId,
          name: dto.name,
          kind: dto.kind,
          isEssential: dto.isEssential,
          monthlyBudgetLimit: budgetLimit,
          icon: dto.icon ?? null,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create category');
      }
      return this.toDto(created);
    } catch (err) {
      if (extractPgErrorCode(err) === '23505') {
        throw new ConflictException('Category already exists');
      }
      throw err;
    }
  }

  async findAll(userId: string): Promise<CategoryDto[]> {
    const rows = await this.databaseService.db
      .select()
      .from(categories)
      .where(eq(categories.userId, userId))
      .orderBy(asc(categories.kind), asc(categories.name));

    return rows.map((row) => this.toDto(row));
  }

  async remove(userId: string, categoryId: string): Promise<{ deleted: boolean }> {
    const deleted = await this.databaseService.db
      .delete(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
      .returning({ id: categories.id });

    if (deleted.length === 0) {
      throw new NotFoundException('Category not found');
    }
    return { deleted: true };
  }

  async seedDefaultsForUser(userId: string): Promise<void> {
    await this.databaseService.db
      .insert(categories)
      .values(
        STARTER_CATEGORIES.map((item) => ({
          userId,
          name: item.name,
          kind: item.kind,
          isEssential: item.isEssential,
          icon: item.icon,
        })),
      )
      .onConflictDoNothing();
  }

  private toDto(row: typeof categories.$inferSelect): CategoryDto {
    return {
      id: row.id,
      userId: row.userId,
      name: row.name,
      kind: row.kind,
      isEssential: row.isEssential,
      monthlyBudgetLimit: row.monthlyBudgetLimit,
      icon: row.icon,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
