import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { badRequest, InternalKeyGuard } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { FlightsService } from '../flights/flights.service';
import { InventoryService } from './inventory.service';

class HoldItemDto {
  @IsString()
  flightId: string;

  @IsIn(['ECONOMY', 'BUSINESS'])
  cabin: 'ECONOMY' | 'BUSINESS';

  @IsInt()
  @Min(1)
  @Max(9)
  quantity: number;
}

class HoldDto {
  @IsString()
  holdRef: string;

  @IsISO8601()
  holdUntil: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HoldItemDto)
  items: HoldItemDto[];
}

class ReleaseDto {
  @IsString()
  holdRef: string;

  @IsOptional()
  @IsString()
  flightId?: string;
}

class SeatHoldDto {
  @IsString()
  holdRef: string;

  @IsString()
  flightId: string;

  @IsArray()
  @ArrayMaxSize(9)
  @IsString({ each: true })
  seatNos: string[];
}

class AutoAssignDto {
  @IsString()
  holdRef: string;

  @IsString()
  flightId: string;

  @IsIn(['ECONOMY', 'BUSINESS'])
  cabin: 'ECONOMY' | 'BUSINESS';

  @IsInt()
  @Min(1)
  @Max(9)
  count: number;

  @IsOptional()
  @IsBoolean()
  allowExit?: boolean;
}

class QuoteDto {
  @IsArray()
  @IsString({ each: true })
  codes: string[];
}

/** REST nội bộ cho booking-service (FI1–FI6). Không có trong bảng định tuyến của Gateway; bắt buộc X-Internal-Key. */
@ApiExcludeController()
@UseGuards(InternalKeyGuard)
@Controller('internal')
export class InternalController {
  constructor(
    private readonly flights: FlightsService,
    private readonly inventory: InventoryService,
    private readonly prisma: PrismaService,
  ) {}

  /** FI1 */
  @Get('flights/:id/fares/:fareCode')
  snapshot(@Param('id') id: string, @Param('fareCode') fareCode: string) {
    return this.flights.snapshot(id, fareCode);
  }

  /** FI2 */
  @Post('inventory/hold')
  @HttpCode(200)
  hold(@Body() dto: HoldDto) {
    return this.inventory.hold(dto.holdRef, new Date(dto.holdUntil), dto.items);
  }

  /** FI3 */
  @Post('inventory/release')
  @HttpCode(200)
  async release(@Body() dto: ReleaseDto) {
    return { released: await this.inventory.release(dto.holdRef, dto.flightId) };
  }

  /** FI4 */
  @Post('seats/hold')
  @HttpCode(200)
  seats(@Body() dto: SeatHoldDto) {
    return this.inventory.holdSeats(dto.holdRef, dto.flightId, dto.seatNos);
  }

  /** FI5 */
  @Post('seats/auto-assign')
  @HttpCode(200)
  autoAssign(@Body() dto: AutoAssignDto) {
    return this.inventory.autoAssign(dto.holdRef, dto.flightId, dto.cabin, dto.count, dto.allowExit ?? false);
  }

  /** FI6: báo giá dịch vụ bổ trợ theo mã (booking không tin giá từ FE). */
  @Post('ancillaries/quote')
  @HttpCode(200)
  async quote(@Body() dto: QuoteDto) {
    const codes = [...new Set(dto.codes)];
    const items = await this.prisma.ancillaryCatalog.findMany({ where: { code: { in: codes }, active: true } });
    const missing = codes.filter((c) => !items.find((i) => i.code === c));
    if (missing.length) throw badRequest('ANCILLARY_NOT_FOUND', 'Mã dịch vụ không tồn tại', { codes: missing });
    return { items };
  }
}
