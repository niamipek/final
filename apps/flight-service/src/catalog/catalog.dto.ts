import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

export class AirportDto {
  /** Mã IATA. @example VII */
  @Matches(/^[A-Za-z]{3}$/)
  code: string;

  /** @example Sân bay quốc tế Vinh */
  @IsString()
  @Length(2, 100)
  name: string;

  /** @example Vinh */
  @IsString()
  @Length(2, 60)
  city: string;
}

export class UpdateAirportDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  city?: string;
}

export class AirlineDto {
  /** @example VN */
  @Matches(/^[A-Z0-9]{2}$/)
  code: string;

  /** 3 số đầu của số vé. @example 738 */
  @Matches(/^\d{3}$/)
  ticketPrefix: string;

  /** @example Vietnam Airlines */
  @IsString()
  @Length(2, 100)
  name: string;
}

export class UpdateAirlineDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @Matches(/^\d{3}$/)
  ticketPrefix?: string;
}

export class AircraftDto {
  /** @example VN-A601 */
  @IsString()
  @Length(3, 20)
  registration: string;

  /** @example Airbus A321 */
  @IsString()
  model: string;

  @IsString()
  airlineId: string;

  /**
   * Sơ đồ ghế. Bỏ trống thì dùng layout A321 mặc định.
   * @example {"cabins":[{"cabin":"BUSINESS","fromRow":1,"toRow":3,"letters":"ACDF"},{"cabin":"ECONOMY","fromRow":4,"toRow":30,"letters":"ABCDEF"}],"front":{"rows":[4,5],"fee":80000},"exit":{"rows":[12,13],"fee":120000}}
   */
  @IsOptional()
  @IsObject()
  seatLayout?: Record<string, any>;
}

export class UpdateAircraftDto {
  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsObject()
  seatLayout?: Record<string, any>;
}

export class FareFamilyDto {
  /** @example ECO_STANDARD */
  @Matches(/^[A-Z_]{3,20}$/)
  code: string;

  @IsIn(['ECONOMY', 'BUSINESS'])
  cabin: 'ECONOMY' | 'BUSINESS';

  /** @example Phổ thông Tiêu chuẩn */
  @IsString()
  name: string;

  @IsInt()
  @Min(0)
  carryOnKg: number;

  @IsInt()
  @Min(0)
  checkedKg: number;

  @IsBoolean()
  changeable: boolean;

  @IsInt()
  @Min(0)
  changeFee: number;

  @IsBoolean()
  refundable: boolean;

  /** Phần trăm phí hoàn (0–100) */
  @IsInt()
  @Min(0)
  @Max(100)
  refundFeePct: number;

  /** NONE: mọi ghế tính phí · STANDARD: ghế thường miễn phí · ALL: miễn phí mọi ghế */
  @IsIn(['NONE', 'STANDARD', 'ALL'])
  freeSeatSelection: 'NONE' | 'STANDARD' | 'ALL';

  /** Phí ghế thường khi freeSeatSelection = NONE */
  @IsOptional()
  @IsInt()
  @Min(0)
  standardSeatFee?: number;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class AncillaryDto {
  /** @example BAG20 */
  @Matches(/^[A-Z0-9_]{2,20}$/)
  code: string;

  @IsIn(['BAGGAGE', 'MEAL'])
  type: 'BAGGAGE' | 'MEAL';

  /** @example Hành lý ký gửi thêm 20kg */
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  weightKg?: number;

  @IsInt()
  @Min(0)
  price: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
