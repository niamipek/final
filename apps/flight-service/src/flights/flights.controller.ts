import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard, CurrentUser, RequestUser } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { FlightsService } from './flights.service';
import { CreateFlightDto, FlightStatusDto, ListFlightsQuery, PaxQuery, SearchQuery, SetFaresDto, UpdateFlightDto } from './flights.dto';

@ApiTags('Chuyến bay (public)')
@Controller('api')
export class PublicFlightsController {
  constructor(private readonly flights: FlightsService, private readonly prisma: PrismaService) {}

  @Get('airports')
  @ApiOperation({ summary: 'F1 · UC07 Danh sách sân bay' })
  airports() {
    return this.prisma.airport.findMany({ orderBy: { city: 'asc' } });
  }

  @Get('flights/search')
  @ApiOperation({ summary: 'F2 · UC07 Tìm chuyến một chiều/khứ hồi, lọc và sắp xếp (cache Redis 60s)' })
  search(@Query() q: SearchQuery) {
    return this.flights.search(q);
  }

  @Get('flights/:id')
  @ApiOperation({ summary: 'F3 · UC09 Chi tiết chuyến bay và giá gói; truyền số khách để có giá tạm tính' })
  detail(@Param('id') id: string, @Query() pax: PaxQuery) {
    return this.flights.detail(id, pax);
  }

  @Get('flights/:id/seats')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'F4 · UC10 Sơ đồ ghế và trạng thái ghế' })
  seats(@CurrentUser() _user: RequestUser, @Param('id') id: string) {
    return this.flights.seatMap(id);
  }

  @Get('ancillaries')
  @ApiOperation({ summary: 'F5 · UC31 Danh mục dịch vụ bổ trợ đang bán' })
  ancillaries(@Query('flightId') _flightId?: string) {
    return this.prisma.ancillaryCatalog.findMany({ where: { active: true }, orderBy: [{ type: 'asc' }, { price: 'asc' }] });
  }
}

@ApiTags('Admin · Chuyến bay')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('api/admin/flights')
export class AdminFlightsController {
  constructor(private readonly flights: FlightsService) {}

  @Get()
  @ApiOperation({ summary: 'F12 · UC12 Danh sách chuyến bay' })
  list(@Query() q: ListFlightsQuery) {
    return this.flights.list(q);
  }

  @Post()
  @ApiOperation({ summary: 'F12 · UC12 Tạo chuyến bay (tự sinh ghế và tồn chỗ từ seatLayout)' })
  create(@Body() dto: CreateFlightDto) {
    return this.flights.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'F13 · UC12 Chi tiết chuyến bay' })
  get(@Param('id') id: string) {
    return this.flights.get(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'F13 · UC12 Sửa chuyến bay (đổi giờ chỉ khi chưa có khách; có khách thì dùng DELAYED)' })
  update(@Param('id') id: string, @Body() dto: UpdateFlightDto) {
    return this.flights.update(id, dto);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'F14 · UC12 Đổi trạng thái DELAYED / CANCELLED (phát flight.status_changed)' })
  status(@Param('id') id: string, @Body() dto: FlightStatusDto) {
    return this.flights.changeStatus(id, dto);
  }

  @Put(':id/fares')
  @ApiOperation({ summary: 'F17 · UC13 Đặt giá cho từng gói trên chuyến bay' })
  fares(@Param('id') id: string, @Body() dto: SetFaresDto) {
    return this.flights.setFares(id, dto);
  }
}
