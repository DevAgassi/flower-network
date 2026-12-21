import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { AnalyticsDashboard } from './analytics-dashboard.service.js';
import {
  type DashboardDto,
  type DashboardQuery,
  dashboardQuerySchema,
  dashboardSchema,
} from './analytics.contract.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Owner dashboard: sales, margin and waste of a period (ANL-03). */
@ApiTags('analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly dashboard: AnalyticsDashboard) {}

  @Get('dashboard')
  @RequirePermission('analytics:read')
  @ApiOperation({
    summary: 'Sales, margin and waste of a period',
    description:
      'Business days in the network time zone, at most 366. Sales are live (real-time rollup); returns, waste and top lists come from the daily views and are as of `refreshedAt`. Limited to the stores the user works with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: dashboardSchema })
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Bad date, `from` after `to`, or a period over 366 days',
    ),
  )
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  @ApiResponse(error(HttpStatus.FORBIDDEN, 'No access to the store'))
  // Swagger does not expand a query object schema into parameters.
  @ApiQuery({
    name: 'from',
    required: false,
    type: String,
    format: 'date',
    description: 'First business day (YYYY-MM-DD); default 29 days before `to`',
  })
  @ApiQuery({
    name: 'to',
    required: false,
    type: String,
    format: 'date',
    description: 'Last business day, inclusive (YYYY-MM-DD); default today',
  })
  @ApiQuery({
    name: 'locationId',
    required: false,
    type: String,
    format: 'uuid',
    description: 'Only this store; omit for every store the user may access',
  })
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: dashboardQuerySchema }) query: DashboardQuery,
  ): Promise<DashboardDto> {
    return this.dashboard.get(user, query);
  }
}
