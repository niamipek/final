import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class PaxQuery {
  /** Số người lớn (ADT) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9)
  adults?: number;

  /** Số trẻ em (CHD) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(8)
  children?: number;

  /** Số em bé (INF) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9)
  infants?: number;
}

export class SearchQuery extends PaxQuery {
  @IsIn(['ONE_WAY', 'ROUND_TRIP'])
  tripType: 'ONE_WAY' | 'ROUND_TRIP' = 'ONE_WAY';

  /** @example SGN */
  @Matches(/^[A-Za-z]{3}$/)
  from: string;

  /** @example HAN */
  @Matches(/^[A-Za-z]{3}$/)
  to: string;

  /** @example 2026-12-05 */
  @IsDateString()
  departDate: string;

  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @IsOptional()
  @IsIn(['ECONOMY', 'BUSINESS'])
  cabin?: 'ECONOMY' | 'BUSINESS' = 'ECONOMY';

  @IsOptional()
  @IsIn(['price', 'departTime', 'duration'])
  sort?: 'price' | 'departTime' | 'duration';

  /** Mã hãng, phân tách bằng dấu phẩy. @example VN,VJ */
  @IsOptional()
  @IsString()
  airlines?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  minPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  maxPrice?: number;

  /** Giờ cất cánh từ (HH:mm, giờ Việt Nam). @example 06:00 */
  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/)
  departFrom?: string;

  /** Giờ cất cánh đến (HH:mm). @example 12:00 */
  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/)
  departTo?: string;
}

export class FlightFareInput {
  /** @example ECO_STANDARD */
  @IsString()
  fareFamilyCode: string;

  /** Giá vé gốc người lớn (VND) */
  @IsInt()
  @Min(1)
  price: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CreateFlightDto {
  /** @example VN213 */
  @Matches(/^[A-Z0-9]{2}\d{1,4}$/)
  flightNo: string;

  @IsString()
  airlineId: string;

  @IsString()
  aircraftId: string;

  /** @example SGN */
  @Length(3, 3)
  originCode: string;

  /** @example HAN */
  @Length(3, 3)
  destinationCode: string;

  /** @example 2026-12-10T01:00:00.000Z */
  @IsISO8601()
  departAt: string;

  @IsISO8601()
  arriveAt: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FlightFareInput)
  fares?: FlightFareInput[];
}

export class UpdateFlightDto {
  @IsOptional()
  @Matches(/^[A-Z0-9]{2}\d{1,4}$/)
  flightNo?: string;

  @IsOptional()
  @IsISO8601()
  departAt?: string;

  @IsOptional()
  @IsISO8601()
  arriveAt?: string;
}

export class FlightStatusDto {
  @IsIn(['DELAYED', 'CANCELLED'])
  status: 'DELAYED' | 'CANCELLED';

  /** Bắt buộc khi DELAYED: giờ khởi hành mới */
  @IsOptional()
  @IsISO8601()
  newDepartAt?: string;

  /** Nếu bỏ trống thì dời theo cùng khoảng trễ */
  @IsOptional()
  @IsISO8601()
  newArriveAt?: string;
}

export class SetFaresDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => FlightFareInput)
  fares: FlightFareInput[];
}

export class ListFlightsQuery {
  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  to?: string;

  @IsOptional()
  @IsIn(['SCHEDULED', 'DELAYED', 'CANCELLED', 'DEPARTED'])
  status?: string;

  @IsOptional()
  page?: number;

  @IsOptional()
  limit?: number;
}
