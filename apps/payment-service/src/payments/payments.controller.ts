import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuard, CurrentUser, RequestUser } from '@fb/common';
import { clientIp, VnpParams } from '../vnpay';
import { AdminPaymentsQuery, AdminRefundsQuery, CreatePaymentDto, PagingQuery, RevenueQuery } from './payments.dto';
import { PaymentsService } from './payments.service';
import { RefundsService } from './refunds.service';
import { ReportsService } from './reports.service';

@ApiTags('Payment')
@Controller('api/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('vnpay')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'P1 · UC23 Tạo URL thanh toán VNPay (body {bookingId} hoặc {bookingId, changeId} khi trả tiền đổi chuyến)',
    description: 'Số tiền lấy từ booking-service (BI1/BI2), không nhận từ FE. Gọi lại khi tổng tiền chưa đổi thì trả lại URL cũ.',
  })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreatePaymentDto, @Req() req: Request) {
    return this.payments.create(user, dto, clientIp(req.headers['x-forwarded-for'], req.socket?.remoteAddress));
  }

  @Get('vnpay/ipn')
  @HttpCode(200)
  @ApiOperation({ summary: 'P2 · UC24 IPN từ VNPay (server-to-server). Xác thực bằng vnp_SecureHash, trả {RspCode, Message}' })
  ipn(@Query() q: VnpParams) {
    return this.payments.ipn(q);
  }

  @Get('vnpay/return')
  @ApiOperation({ summary: 'P3 · UC24 Kiểm tra tham số return URL để FE hiển thị kết quả (trạng thái chính thức lấy từ IPN)' })
  returnUrl(@Query() q: VnpParams) {
    return this.payments.returnResult(q);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'P4 · UC26 Lịch sử giao dịch của tôi' })
  mine(@CurrentUser() user: RequestUser, @Query() q: PagingQuery) {
    return this.payments.mine(user, q);
  }

  @Get('bookings/:bookingId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'P5 · UC26 Các giao dịch của một booking (chủ booking hoặc admin)' })
  forBooking(@CurrentUser() user: RequestUser, @Param('bookingId') bookingId: string) {
    return this.payments.forBooking(user, bookingId);
  }
}

@ApiTags('Admin · Payment')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('api/admin')
export class AdminPaymentsController {
  constructor(private readonly payments: PaymentsService, private readonly refunds: RefundsService, private readonly reports: ReportsService) {}

  @Get('payments')
  @ApiOperation({ summary: 'P6 · UC26 Danh sách giao dịch (lọc trạng thái, booking, PNR, mã giao dịch, ngày tạo)' })
  list(@Query() q: AdminPaymentsQuery) {
    return this.payments.adminList(q);
  }

  @Get('refunds')
  @ApiOperation({ summary: 'P7 · UC25 Danh sách hoàn tiền (lọc status=FAILED để xử lý)' })
  refundList(@Query() q: AdminRefundsQuery) {
    return this.refunds.list(q);
  }

  @Post('refunds/:id/retry')
  @HttpCode(200)
  @ApiOperation({ summary: 'P8 · UC25 Xử lý lại khoản hoàn tiền FAILED' })
  retry(@Param('id') id: string) {
    return this.refunds.retry(id);
  }

  @Get('reports/revenue')
  @ApiOperation({ summary: 'P9 · UC30 Doanh thu theo ngày / tháng: tiền thu, tiền hoàn, thực thu' })
  revenue(@Query() q: RevenueQuery) {
    return this.reports.revenue(q);
  }
}
