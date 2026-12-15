import { Module } from '@nestjs/common';
import { CsvImportService } from './csv-import.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService, CsvImportService],
  exports: [DocumentsService, CsvImportService],
})
export class DocumentsModule {}
