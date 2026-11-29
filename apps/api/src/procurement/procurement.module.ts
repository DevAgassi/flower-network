import { Module } from '@nestjs/common';
import { SuppliersController } from './suppliers.controller.js';
import { SuppliersService } from './suppliers.service.js';

/**
 * Procurement: the supplier directory (PRC-01); goods receipts follow in
 * PRC-02. Other modules import this module and use `SuppliersService`.
 */
@Module({
  controllers: [SuppliersController],
  providers: [SuppliersService],
  exports: [SuppliersService],
})
export class ProcurementModule {}
