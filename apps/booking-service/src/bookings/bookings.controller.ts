import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequestUser } from '@fb/common';
import { LOOKUP_HEADER } from '../lookup-token';
import {
  ApplyVoucherDto,
  ChangeDto,
  ChangeQuoteQuery,
  CheckinDto,
  CreateBookingDto,
  LookupDto,
  MyBookingsQuery,
  SelectAncillariesDto,
  SelectSeatsDto,
} from './bookings.dto';
import { BookingsService } from './bookings.service';
import { LifecycleService } from './lifecycle.service';
import { CheckinService } from './checkin.service';
import { ChangeService } from './change.service';

const LookupHeader = () => ApiHeader({ name: 'X-Lookup-Token', required: false, description: 'lookupToken từ B7 (khách không đăng nhập)' });

@ApiTags('Booking')
@ApiBearerAuth()
@Controller('api/bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly lifecycle: LifecycleService,
    private readonly checkins: CheckinService,
    private readonly changes: ChangeService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'B1 · UC14+UC15 Tạo booking, giữ chỗ 15 phút, trả về PNR' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateBookingDto) {
    return this.bookings.create(user, dto);
  }

  @Get('me')
  @ApiOperation({ summary: 'B2 · UC17 Booking của tôi (lọc trạng thái / tab upcoming|past, phân trang)' })
  mine(@CurrentUser() user: RequestUser, @Query() q: MyBookingsQuery) {
    return this.bookings.mine(user, q);
  }

  @Post('lookup')
  @HttpCode(200)
  @ApiOperation({ summary: 'B7 · UC32 Tra cứu bằng PNR + họ, trả về lookupToken (30 phút)' })
  lookup(@Body() dto: LookupDto) {
    return this.bookings.lookup(dto);
  }

  @Get(':id')
  @LookupHeader()
  @ApiSecurity('lookup')
  @ApiOperation({ summary: 'B3 · UC17 Chi tiết booking (chủ booking hoặc lookupToken)' })
  detail(@CurrentUser(true) user: RequestUser | undefined, @Headers(LOOKUP_HEADER) token: string | undefined, @Param('id') id: string) {
    return this.bookings.detail(id, user, token);
  }

  @Put(':id/seats')
  @ApiOperation({ summary: 'B4 · UC10 Chọn / đổi ghế cho hành khách × chặng (tính phí ghế theo gói)' })
  seats(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: SelectSeatsDto) {
    return this.bookings.selectSeats(id, user, dto);
  }

  @Put(':id/ancillaries')
  @ApiOperation({ summary: 'B5 · UC31 Chọn dịch vụ bổ trợ (thay toàn bộ lựa chọn cũ)' })
  ancillaries(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: SelectAncillariesDto) {
    return this.bookings.selectAncillaries(id, user, dto);
  }

  @Get(':id/ticket')
  @LookupHeader()
  @ApiSecurity('lookup')
  @ApiOperation({ summary: 'B6 · UC20 Vé điện tử (PNR, số vé, QR)' })
  ticket(@CurrentUser(true) user: RequestUser | undefined, @Headers(LOOKUP_HEADER) token: string | undefined, @Param('id') id: string) {
    return this.bookings.ticket(id, user, token);
  }

  @Get(':id/refund-quote')
  @ApiOperation({ summary: 'B8 · UC18 Xem trước số tiền được hoàn' })
  refundQuote(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.lifecycle.refundQuote(id, user);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'B9 · UC18 Hủy booking (đã thanh toán thì yêu cầu hoàn tiền theo fare rule)' })
  cancel(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.lifecycle.cancelByCustomer(id, user);
  }

  @Post(':id/check-in')
  @HttpCode(200)
  @LookupHeader()
  @ApiSecurity('lookup')
  @ApiOperation({ summary: 'B10 · UC21 Check-in online (24h → 1h trước giờ bay; tự gán ghế nếu chưa chọn)' })
  checkin(
    @CurrentUser(true) user: RequestUser | undefined,
    @Headers(LOOKUP_HEADER) token: string | undefined,
    @Param('id') id: string,
    @Body() dto: CheckinDto,
  ) {
    return this.checkins.checkin(id, user, token, dto);
  }

  @Get(':id/boarding-pass')
  @LookupHeader()
  @ApiSecurity('lookup')
  @ApiOperation({ summary: 'B11 · UC21 Boarding pass (QR, cửa, giờ lên máy bay)' })
  boardingPass(@CurrentUser(true) user: RequestUser | undefined, @Headers(LOOKUP_HEADER) token: string | undefined, @Param('id') id: string) {
    return this.checkins.boardingPass(id, user, token);
  }

  @Post(':id/voucher')
  @HttpCode(200)
  @ApiOperation({ summary: 'B12 · UC16 Áp mã giảm giá' })
  voucher(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: ApplyVoucherDto) {
    return this.bookings.applyVoucher(id, user, dto);
  }

  @Get(':id/change-quote')
  @ApiOperation({ summary: 'B13 · UC33 Báo giá đổi chuyến (chênh lệch + phí đổi)' })
  changeQuote(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() q: ChangeQuoteQuery) {
    return this.changes.quote(id, user, q);
  }

  @Post(':id/change')
  @HttpCode(200)
  @ApiOperation({ summary: 'B14 · UC33 Đổi chuyến: giữ chỗ chuyến mới, trả changeId để thanh toán qua P1' })
  change(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: ChangeDto) {
    return this.changes.request(id, user, dto);
  }
}
