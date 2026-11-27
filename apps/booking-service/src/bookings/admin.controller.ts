import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard, badRequest, conflict, notFound, paging, vnDayRange } from '@fb/common';
import { Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma.service';
import { vnDate } from '../rules';
import { AdminBookingsQuery, SalesQuery, VoucherDto } from './bookings.dto';
import { BookingsService } from './bookings.service';
import { FULL_INCLUDE, sortSegments, toView } from './view';

@ApiTags('Admin · Booking')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('api/admin')
export class AdminBookingsController {
  constructor(private readonly prisma: PrismaService, private readonly bookings: BookingsService) {}

  @Get('bookings')
  @ApiOperation({ summary: 'B15 · UC22 Danh sách booking (lọc PNR, chuyến, trạng thái, email, ngày đặt)' })
  async list(@Query() q: AdminBookingsQuery) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const where: Prisma.BookingWhereInput = {
      ...(q.pnr ? { pnr: q.pnr.toUpperCase() } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.email ? { contactEmail: { contains: q.email.toLowerCase() } } : {}),
      ...(q.flightId ? { segments: { some: { flightId: q.flightId } } } : {}),
      ...(q.from || q.to
        ? { createdAt: { ...(q.from ? { gte: vnDayRange(q.from)[0] } : {}), ...(q.to ? { lt: vnDayRange(q.to)[1] } : {}) } }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({ where, include: FULL_INCLUDE, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.booking.count({ where }),
    ]);
    return {
      data: rows.map((b) => ({
        id: b.id,
        pnr: b.pnr,
        userId: b.userId,
        status: b.status,
        contactEmail: b.contactEmail,
        passengers: b.passengers.length,
        flights: sortSegments(b.segments).map((s) => `${s.flightNo} ${s.origin}-${s.destination} ${s.departAt.toISOString()}`),
        totalAmount: b.totalAmount,
        paidAmount: b.paidAmount,
        refundAmount: b.refundAmount,
        createdAt: b.createdAt,
      })),
      meta: { page, limit, total },
    };
  }

  @Get('bookings/:id')
  @ApiOperation({ summary: 'B16 · UC22 Chi tiết booking' })
  async detail(@Param('id') id: string) {
    const b = await this.bookings.load(id);
    return { ...toView(b), userId: b.userId, paymentId: b.paymentId, changes: b.changes };
  }

  @Get('reports/sales')
  @ApiOperation({ summary: 'B17 · UC30 Số vé bán, doanh thu vé / ghế / dịch vụ bổ trợ theo ngày và theo tuyến (from/to: YYYY-MM-DD)' })
  async sales(@Query() q: SalesQuery) {
    const start = q.from ? vnDayRange(q.from)[0] : new Date(Date.now() - 30 * 86400_000);
    const end = q.to ? vnDayRange(q.to)[1] : new Date(Date.now() + 86400_000);
    const rows = await this.prisma.booking.findMany({
      where: { confirmedAt: { gte: start, lt: end }, status: { in: ['CONFIRMED', 'CHECKED_IN', 'COMPLETED'] } },
      include: FULL_INCLUDE,
    });
    type Agg = { tickets: number; ticketRevenue: number; seatRevenue: number; ancillaryRevenue: number; bookings: number };
    const blank = (): Agg => ({ tickets: 0, ticketRevenue: 0, seatRevenue: 0, ancillaryRevenue: 0, bookings: 0 });
    const byDay = new Map<string, Agg>();
    const byRoute = new Map<string, Agg>();
    const totals = blank();
    for (const b of rows) {
      const day = vnDate(b.confirmedAt!);
      const d = byDay.get(day) ?? blank();
      d.bookings++;
      totals.bookings++;
      for (const s of b.segments) {
        const route = `${s.origin}-${s.destination}`;
        const r = byRoute.get(route) ?? blank();
        for (const p of b.passengers) {
          const ps = p.segments.find((x) => x.segmentId === s.id)!;
          const anc = ps.ancillaries.reduce((a, x) => a + x.price, 0);
          for (const agg of [d, r, totals]) {
            agg.tickets++;
            agg.ticketRevenue += ps.fare + ps.tax;
            agg.seatRevenue += ps.seatFee;
            agg.ancillaryRevenue += anc;
          }
        }
        byRoute.set(route, r);
      }
      byDay.set(day, d);
    }
    return {
      from: start,
      to: end,
      totals,
      byDay: [...byDay.entries()].sort().map(([date, a]) => ({ date, ...a })),
      byRoute: [...byRoute.entries()].sort().map(([route, a]) => ({ route, ...a })),
    };
  }

  // ---------------------------------------------------------------- B18 voucher (UC16)

  @Get('vouchers')
  @ApiOperation({ summary: 'B18 · UC16 Danh sách mã giảm giá' })
  vouchers() {
    return this.prisma.voucher.findMany({ orderBy: { createdAt: 'desc' } });
  }

  @Post('vouchers')
  @ApiOperation({ summary: 'B18 · UC16 Tạo mã giảm giá' })
  async createVoucher(@Body() dto: VoucherDto) {
    this.validateVoucher(dto);
    return this.prisma.voucher.create({ data: this.voucherData(dto) }).catch((e) => {
      if (e?.code === 'P2002') throw conflict('DUPLICATE_CODE', 'Mã giảm giá đã tồn tại');
      throw e;
    });
  }

  @Put('vouchers/:code')
  @ApiOperation({ summary: 'B18 · UC16 Sửa mã giảm giá' })
  async updateVoucher(@Param('code') code: string, @Body() dto: VoucherDto) {
    if (!(await this.prisma.voucher.findUnique({ where: { code } }))) throw notFound('VOUCHER_NOT_FOUND', 'Không tìm thấy mã giảm giá');
    this.validateVoucher(dto);
    const { code: _c, ...data } = this.voucherData(dto);
    return this.prisma.voucher.update({ where: { code }, data });
  }

  @Delete('vouchers/:code')
  @ApiOperation({ summary: 'B18 · UC16 Ngừng mã giảm giá (không xóa cứng vì booking cũ còn tham chiếu)' })
  async deleteVoucher(@Param('code') code: string) {
    if (!(await this.prisma.voucher.findUnique({ where: { code } }))) throw notFound('VOUCHER_NOT_FOUND', 'Không tìm thấy mã giảm giá');
    await this.prisma.voucher.update({ where: { code }, data: { active: false } });
    return { success: true };
  }

  private validateVoucher(dto: VoucherDto) {
    if (dto.type === 'PERCENT' && dto.value > 100) throw badRequest('VALIDATION_ERROR', 'Phần trăm giảm tối đa 100');
    if (new Date(dto.validTo) <= new Date(dto.validFrom)) throw badRequest('VALIDATION_ERROR', 'validTo phải sau validFrom');
  }

  private voucherData(dto: VoucherDto) {
    return {
      code: dto.code,
      description: dto.description,
      type: dto.type,
      value: dto.value,
      maxDiscount: dto.maxDiscount ?? null,
      minAmount: dto.minAmount ?? 0,
      validFrom: new Date(dto.validFrom),
      validTo: new Date(dto.validTo),
      usageLimit: dto.usageLimit,
      active: dto.active ?? true,
    };
  }
}
