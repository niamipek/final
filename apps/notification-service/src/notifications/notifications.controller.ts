import { Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AdminGuard } from '@fb/common';
import { TEMPLATES } from '../templates';
import { NotificationsService } from './notifications.service';

const STATUSES = ['PENDING', 'SENT', 'FAILED'] as const;

export class NotificationsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  @IsOptional()
  @IsIn(Object.keys(TEMPLATES))
  type?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  bookingId?: string;

  @IsOptional()
  @IsString()
  pnr?: string;
}

@ApiTags('Admin · Notification')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('api/admin/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'N1 · UC27–29 Nhật ký email đã gửi / lỗi (lọc trạng thái, loại event, email, booking, PNR)' })
  list(@Query() q: NotificationsQuery) {
    return this.notifications.list(q);
  }

  @Post(':id/resend')
  @HttpCode(200)
  @ApiOperation({ summary: 'N2 · UC27 Gửi lại email lỗi (FAILED)' })
  resend(@Param('id') id: string) {
    return this.notifications.resend(id);
  }
}

