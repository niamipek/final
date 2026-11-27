import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard, conflict, notFound, vnDayRange } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { DEFAULT_LAYOUT, SeatLayout, validateLayout } from '../layout';
import {
  AircraftDto,
  AirlineDto,
  AirportDto,
  AncillaryDto,
  FareFamilyDto,
  UpdateAircraftDto,
  UpdateAirlineDto,
  UpdateAirportDto,
} from './catalog.dto';

/** Prisma P2002 (unique) → 409 trùng mã. */
function duplicate(e: any, what: string): never {
  if (e?.code === 'P2002') throw conflict('DUPLICATE_CODE', `${what} đã tồn tại`);
  throw e;
}

@ApiTags('Admin · Danh mục (sân bay, hãng, máy bay, gói giá, dịch vụ bổ trợ)')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('api/admin')
export class AdminCatalogController {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- sân bay
  @Get('airports')
  @ApiOperation({ summary: 'F6 · UC11 Danh sách sân bay' })
  airports() {
    return this.prisma.airport.findMany({ orderBy: { code: 'asc' } });
  }

  @Post('airports')
  @ApiOperation({ summary: 'F6 · UC11 Thêm sân bay' })
  createAirport(@Body() dto: AirportDto) {
    return this.prisma.airport.create({ data: { ...dto, code: dto.code.toUpperCase() } }).catch((e) => duplicate(e, 'Mã sân bay'));
  }

  @Put('airports/:code')
  @ApiOperation({ summary: 'F7 · UC11 Sửa sân bay' })
  async updateAirport(@Param('code') code: string, @Body() dto: UpdateAirportDto) {
    await this.mustExist(this.prisma.airport.findUnique({ where: { code: code.toUpperCase() } }), 'AIRPORT_NOT_FOUND');
    return this.prisma.airport.update({ where: { code: code.toUpperCase() }, data: dto });
  }

  @Delete('airports/:code')
  @ApiOperation({ summary: 'F7 · UC11 Xóa sân bay (409 nếu đang được chuyến bay dùng)' })
  async deleteAirport(@Param('code') code: string) {
    const c = code.toUpperCase();
    await this.mustExist(this.prisma.airport.findUnique({ where: { code: c } }), 'AIRPORT_NOT_FOUND');
    const used = await this.prisma.flight.count({ where: { OR: [{ originCode: c }, { destinationCode: c }] } });
    if (used) throw conflict('RESOURCE_IN_USE', `Sân bay đang được ${used} chuyến bay sử dụng`);
    await this.prisma.airport.delete({ where: { code: c } });
    return { success: true };
  }

  // ---------------------------------------------------------------- hãng bay
  @Get('airlines')
  @ApiOperation({ summary: 'F8 · UC11 Danh sách hãng bay' })
  airlines() {
    return this.prisma.airline.findMany({ orderBy: { code: 'asc' } });
  }

  @Post('airlines')
  @ApiOperation({ summary: 'F8 · UC11 Thêm hãng bay' })
  createAirline(@Body() dto: AirlineDto) {
    return this.prisma.airline.create({ data: dto }).catch((e) => duplicate(e, 'Mã hãng'));
  }

  @Put('airlines/:id')
  @ApiOperation({ summary: 'F9 · UC11 Sửa hãng bay' })
  async updateAirline(@Param('id') id: string, @Body() dto: UpdateAirlineDto) {
    await this.mustExist(this.prisma.airline.findUnique({ where: { id } }), 'AIRLINE_NOT_FOUND');
    return this.prisma.airline.update({ where: { id }, data: dto });
  }

  @Delete('airlines/:id')
  @ApiOperation({ summary: 'F9 · UC11 Xóa hãng bay' })
  async deleteAirline(@Param('id') id: string) {
    await this.mustExist(this.prisma.airline.findUnique({ where: { id } }), 'AIRLINE_NOT_FOUND');
    const used = (await this.prisma.flight.count({ where: { airlineId: id } })) + (await this.prisma.aircraft.count({ where: { airlineId: id } }));
    if (used) throw conflict('RESOURCE_IN_USE', 'Hãng đang có máy bay hoặc chuyến bay');
    await this.prisma.airline.delete({ where: { id } });
    return { success: true };
  }

  // ---------------------------------------------------------------- máy bay
  @Get('aircrafts')
  @ApiOperation({ summary: 'F10 · UC11 Danh sách máy bay' })
  aircrafts() {
    return this.prisma.aircraft.findMany({ include: { airline: true }, orderBy: { registration: 'asc' } });
  }

  @Post('aircrafts')
  @ApiOperation({ summary: 'F10 · UC11 Thêm máy bay kèm seatLayout' })
  async createAircraft(@Body() dto: AircraftDto) {
    await this.mustExist(this.prisma.airline.findUnique({ where: { id: dto.airlineId } }), 'AIRLINE_NOT_FOUND');
    const layout = (dto.seatLayout as SeatLayout) ?? DEFAULT_LAYOUT;
    validateLayout(layout);
    return this.prisma.aircraft
      .create({ data: { registration: dto.registration.toUpperCase(), model: dto.model, airlineId: dto.airlineId, seatLayout: layout as any } })
      .catch((e) => duplicate(e, 'Số đăng ký máy bay'));
  }

  @Put('aircrafts/:id')
  @ApiOperation({ summary: 'F11 · UC11 Sửa máy bay (đổi layout chỉ áp dụng cho chuyến tạo sau)' })
  async updateAircraft(@Param('id') id: string, @Body() dto: UpdateAircraftDto) {
    await this.mustExist(this.prisma.aircraft.findUnique({ where: { id } }), 'AIRCRAFT_NOT_FOUND');
    if (dto.seatLayout) validateLayout(dto.seatLayout as SeatLayout);
    return this.prisma.aircraft.update({ where: { id }, data: { model: dto.model, ...(dto.seatLayout ? { seatLayout: dto.seatLayout } : {}) } });
  }

  @Delete('aircrafts/:id')
  @ApiOperation({ summary: 'F11 · UC11 Xóa máy bay' })
  async deleteAircraft(@Param('id') id: string) {
    await this.mustExist(this.prisma.aircraft.findUnique({ where: { id } }), 'AIRCRAFT_NOT_FOUND');
    if (await this.prisma.flight.count({ where: { aircraftId: id } })) throw conflict('RESOURCE_IN_USE', 'Máy bay đang được chuyến bay sử dụng');
    await this.prisma.aircraft.delete({ where: { id } });
    return { success: true };
  }

  // ---------------------------------------------------------------- gói giá (UC13)
  @Get('fare-families')
  @ApiOperation({ summary: 'F15 · UC13 Danh sách gói giá kèm fare rule' })
  fareFamilies() {
    return this.prisma.fareFamily.findMany({ orderBy: [{ cabin: 'asc' }, { sortOrder: 'asc' }] });
  }

  @Post('fare-families')
  @ApiOperation({ summary: 'F15 · UC13 Tạo gói giá' })
  createFareFamily(@Body() dto: FareFamilyDto) {
    return this.prisma.fareFamily.create({ data: dto }).catch((e) => duplicate(e, 'Mã gói'));
  }

  @Put('fare-families/:code')
  @ApiOperation({ summary: 'F16 · UC13 Sửa gói giá (không ảnh hưởng booking cũ vì booking lưu snapshot)' })
  async updateFareFamily(@Param('code') code: string, @Body() dto: FareFamilyDto) {
    await this.mustExist(this.prisma.fareFamily.findUnique({ where: { code } }), 'FARE_FAMILY_NOT_FOUND');
    const { code: _ignored, ...data } = dto;
    return this.prisma.fareFamily.update({ where: { code }, data });
  }

  @Delete('fare-families/:code')
  @ApiOperation({ summary: 'F16 · UC13 Xóa gói giá' })
  async deleteFareFamily(@Param('code') code: string) {
    await this.mustExist(this.prisma.fareFamily.findUnique({ where: { code } }), 'FARE_FAMILY_NOT_FOUND');
    if (await this.prisma.flightFare.count({ where: { fareFamilyCode: code } })) throw conflict('RESOURCE_IN_USE', 'Gói đang được bán trên chuyến bay');
    await this.prisma.fareFamily.delete({ where: { code } });
    return { success: true };
  }

  // ---------------------------------------------------------------- dịch vụ bổ trợ (UC34)
  @Get('ancillaries')
  @ApiOperation({ summary: 'F18 · UC34 Danh mục dịch vụ bổ trợ' })
  ancillaries() {
    return this.prisma.ancillaryCatalog.findMany({ orderBy: [{ type: 'asc' }, { price: 'asc' }] });
  }

  @Post('ancillaries')
  @ApiOperation({ summary: 'F18 · UC34 Thêm dịch vụ bổ trợ' })
  createAncillary(@Body() dto: AncillaryDto) {
    return this.prisma.ancillaryCatalog.create({ data: dto }).catch((e) => duplicate(e, 'Mã dịch vụ'));
  }

  @Put('ancillaries/:code')
  @ApiOperation({ summary: 'F19 · UC34 Sửa dịch vụ bổ trợ' })
  async updateAncillary(@Param('code') code: string, @Body() dto: AncillaryDto) {
    await this.mustExist(this.prisma.ancillaryCatalog.findUnique({ where: { code } }), 'ANCILLARY_NOT_FOUND');
    const { code: _ignored, ...data } = dto;
    return this.prisma.ancillaryCatalog.update({ where: { code }, data });
  }

  @Delete('ancillaries/:code')
  @ApiOperation({ summary: 'F19 · UC34 Ngừng bán dịch vụ bổ trợ (ẩn, không xóa cứng vì booking cũ còn tham chiếu)' })
  async deleteAncillary(@Param('code') code: string) {
    await this.mustExist(this.prisma.ancillaryCatalog.findUnique({ where: { code } }), 'ANCILLARY_NOT_FOUND');
    await this.prisma.ancillaryCatalog.update({ where: { code }, data: { active: false } });
    return { success: true };
  }

  // ---------------------------------------------------------------- báo cáo (UC30)
  @Get('reports/load-factor')
  @ApiOperation({ summary: 'F20 · UC30 Tỉ lệ lấp đầy theo chuyến và theo tuyến (from/to: YYYY-MM-DD)' })
  async loadFactor(@Query('from') from?: string, @Query('to') to?: string) {
    const start = from ? vnDayRange(from)[0] : new Date(Date.now() - 30 * 86400000);
    const end = to ? vnDayRange(to)[1] : new Date(Date.now() + 30 * 86400000);
    const flights = await this.prisma.flight.findMany({
      where: { departAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } },
      include: { inventory: true },
      orderBy: { departAt: 'asc' },
    });
    const byFlight = flights.map((f) => {
      const total = f.inventory.reduce((s, i) => s + i.total, 0);
      const sold = f.inventory.reduce((s, i) => s + i.sold, 0);
      return { flightId: f.id, flightNo: f.flightNo, route: `${f.originCode}-${f.destinationCode}`, departAt: f.departAt, sold, total, loadFactor: total ? sold / total : 0 };
    });
    const routes = new Map<string, { route: string; flights: number; sold: number; total: number }>();
    for (const r of byFlight) {
      const agg = routes.get(r.route) ?? { route: r.route, flights: 0, sold: 0, total: 0 };
      agg.flights++;
      agg.sold += r.sold;
      agg.total += r.total;
      routes.set(r.route, agg);
    }
    return {
      from: start,
      to: end,
      byRoute: [...routes.values()].map((r) => ({ ...r, loadFactor: r.total ? r.sold / r.total : 0 })),
      byFlight,
    };
  }

  private async mustExist<T>(p: Promise<T | null>, code: string): Promise<T> {
    const v = await p;
    if (!v) throw notFound(code, 'Không tìm thấy dữ liệu');
    return v;
  }
}
