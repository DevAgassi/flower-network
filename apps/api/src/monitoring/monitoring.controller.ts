import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermission } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import {
  METRICS_RANGES,
  type MetricsQuery,
  type MonitoringMailDto,
  type MonitoringMetricsDto,
  type MonitoringServicesDto,
  metricsQuerySchema,
  monitoringMailSchema,
  monitoringMetricsSchema,
  monitoringServicesSchema,
} from './monitoring.contract.js';
import { Monitoring } from './monitoring.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** State of the system for the owner (PLT-23). */
@ApiTags('monitoring')
@ApiBearerAuth()
@Controller('monitoring')
export class MonitoringController {
  constructor(private readonly monitoring: Monitoring) {}

  @Get('services')
  @RequirePermission('monitoring:read')
  @ApiOperation({
    summary: 'State of the services the shop runs on',
    description: 'A service without a configured address is left out.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: monitoringServicesSchema,
  })
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  services(): Promise<MonitoringServicesDto> {
    return this.monitoring.services();
  }

  @Get('metrics')
  @RequirePermission('monitoring:read')
  @ApiOperation({
    summary: 'Charts, scrape targets and alert rules of Prometheus',
    description:
      '200 also when Prometheus does not answer: `status` says so and the lists are empty.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: monitoringMetricsSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Unknown range'))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  @ApiQuery({
    name: 'range',
    required: false,
    enum: METRICS_RANGES,
    description: 'Period ending now (default 1h)',
  })
  metrics(
    @Query({ schema: metricsQuerySchema }) { range }: MetricsQuery,
  ): Promise<MonitoringMetricsDto> {
    return this.monitoring.metrics(range);
  }

  @Get('mail')
  @RequirePermission('monitoring:read')
  @ApiOperation({
    summary: 'Latest mail caught by Mailpit',
    description:
      'Only where Mailpit runs (development); never the text of a message.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: monitoringMailSchema })
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN))
  mail(): Promise<MonitoringMailDto> {
    return this.monitoring.mail();
  }
}
