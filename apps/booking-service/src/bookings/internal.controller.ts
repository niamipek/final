import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InternalKeyGuard } from '@fb/common';
import { BookingsService } from './bookings.service';
import { ChangeService } from './change.service';

/** REST nội bộ cho payment-service (BI1, BI2). Không qua Gateway; bắt buộc X-Internal-Key. */
@ApiExcludeController()
@UseGuards(InternalKeyGuard)
@Controller('internal/bookings')
export class InternalBookingsController {
  constructor(private readonly bookings: BookingsService, private readonly changes: ChangeService) {}

  /** BI1: trạng thái, chủ booking, số tiền phải trả, hạn thanh toán (payment không tin số tiền từ FE). */
  @Get(':id')
  async get(@Param('id') id: string) {
    const b = await this.bookings.load(id);
    return {
      id: b.id,
      pnr: b.pnr,
      userId: b.userId,
      status: b.status,
      totalAmount: b.totalAmount,
      expiresAt: b.expiresAt,
      contactEmail: b.contactEmail,
      payable: b.status === 'PENDING_PAYMENT' && b.expiresAt > new Date() && b.totalAmount > 0,
    };
  }

  /** BI2: yêu cầu đổi chuyến chờ thanh toán. */
  @Get(':id/changes/:changeId')
  change(@Param('id') id: string, @Param('changeId') changeId: string) {
    return this.changes.internal(id, changeId);
  }
}
