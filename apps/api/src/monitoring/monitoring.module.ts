import { Module } from '@nestjs/common';
import { MonitoringController } from './monitoring.controller.js';
import { Monitoring } from './monitoring.service.js';

/** Read-only state of the system for the monitoring page of the admin (PLT-23). */
@Module({
  controllers: [MonitoringController],
  providers: [Monitoring],
})
export class MonitoringModule {}
