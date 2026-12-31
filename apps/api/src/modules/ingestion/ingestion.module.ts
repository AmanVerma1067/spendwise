import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { IngestionController, StatementJobController } from './ingestion.controller';
import { IngestionService } from './ingestion.service';
import { StatementQueue } from './statement.queue';

@Module({
  imports: [DocumentsModule],
  controllers: [IngestionController, StatementJobController],
  providers: [IngestionService, StatementQueue],
})
export class IngestionModule {}
