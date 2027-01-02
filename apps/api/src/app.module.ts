import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { DatabaseModule } from './database/database.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuthModule } from './modules/auth/auth.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { CreditModule } from './modules/credit/credit.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { HealthModule } from './modules/health/health.module';
import { IngestionModule } from './modules/ingestion/ingestion.module';
import { LedgerModule } from './modules/ledger/ledger.module';
import { MdmModule } from './modules/mdm/mdm.module';
import { PlanningModule } from './modules/planning/planning.module';
import { StrategyModule } from './modules/strategy/strategy.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'production',
      envFilePath: ['../../.env', '.env'],
    }),
    DatabaseModule,
    AuthModule,
    AccountsModule,
    CategoriesModule,
    LedgerModule,
    MdmModule,
    AnalyticsModule,
    StrategyModule,
    CreditModule,
    PlanningModule,
    ...(process.env.SPENDWISE_PILOT === 'true' ? [] : [DocumentsModule, IngestionModule]),
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
