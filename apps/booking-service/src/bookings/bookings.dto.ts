import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const VN_PHONE = /^(0|\+84)(3|5|7|8|9)\d{8}$/;
const NAME = /^[\p{L} '.-]{2,60}$/u;
const STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'REFUNDED'] as const;

export class SegmentInputDto {
  @IsString()
  flightId: string;

  /** @example ECO_STANDARD */
  @IsString()
  fareFamilyCode: string;

  @IsIn(['OUT', 'IN'])
  direction: 'OUT' | 'IN';
}

export class PassengerDto {
  @IsIn(['ADT', 'CHD', 'INF'])
  type: 'ADT' | 'CHD' | 'INF';

  /** Họ tên như trên giấy tờ. @example Nguyễn Văn An */
  @Matches(NAME, { message: 'fullName chỉ gồm chữ cái và khoảng trắng (2–60 ký tự)' })
  fullName: string;

  /** @example 1995-04-20 */
  @IsDateString({ strict: true })
  dob: string;

  @IsIn(['MALE', 'FEMALE'])
  gender: 'MALE' | 'FEMALE';

  /** CCCD/hộ chiếu; bắt buộc với ADT */
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{6,20}$/, { message: 'idNumber gồm 6–20 chữ/số' })
  idNumber?: string;

  /** INF: chỉ số (0-based) của người lớn đi kèm trong mảng passengers */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(17)
  accompanyingAdultIndex?: number;
}

export class ContactDto {
  @IsEmail()
  email: string;

  /** @example 0912345678 */
  @Matches(VN_PHONE, { message: 'Số điện thoại Việt Nam không hợp lệ' })
  phone: string;
}

export class CreateBookingDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => SegmentInputDto)
  segments: SegmentInputDto[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(18)
  @ValidateNested({ each: true })
  @Type(() => PassengerDto)
  passengers: PassengerDto[];

  @ValidateNested()
  @Type(() => ContactDto)
  contact: ContactDto;
}

export class PagingQuery {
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
}

export class MyBookingsQuery extends PagingQuery {
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  /** upcoming: sắp bay (chờ thanh toán / đã xác nhận / đã check-in); past: đã bay / đã hủy / hết hạn */
  @IsOptional()
  @IsIn(['upcoming', 'past'])
  tab?: 'upcoming' | 'past';
}

export class SeatSelectionDto {
  @IsString()
  segmentId: string;

  @IsString()
  passengerId: string;

  /** @example 12A */
  @Matches(/^\d{1,2}[A-K]$/i)
  seatNo: string;
}

export class SelectSeatsDto {
  /** Danh sách ghế đã chọn. Với mỗi chặng xuất hiện trong danh sách, lựa chọn mới thay toàn bộ lựa chọn cũ. */
  @IsArray()
  @ArrayMaxSize(18)
  @ValidateNested({ each: true })
  @Type(() => SeatSelectionDto)
  selections: SeatSelectionDto[];

  /** Bỏ chọn ghế của các chặng này (về "tự gán khi check-in") */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  clearSegmentIds?: string[];
}

export class AncillaryItemDto {
  @IsString()
  segmentId: string;

  @IsString()
  passengerId: string;

  /** @example BAG20 */
  @IsString()
  code: string;
}

export class SelectAncillariesDto {
  /** Thay toàn bộ dịch vụ đã chọn (mảng rỗng = bỏ hết) */
  @IsArray()
  @ArrayMaxSize(72)
  @ValidateNested({ each: true })
  @Type(() => AncillaryItemDto)
  items: AncillaryItemDto[];
}

export class LookupDto {
  /** @example K7XQ2M */
  @Matches(/^[A-Za-z0-9]{6}$/)
  pnr: string;

  /** Họ của một hành khách (không dấu, không phân biệt hoa thường). @example Nguyen */
  @IsString()
  @Length(1, 30)
  lastName: string;
}

export class CheckinDto {
  @IsString()
  segmentId: string;

  /** Bỏ trống = mọi hành khách. INF được check-in cùng người lớn đi kèm. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  passengerIds?: string[];
}

export class ApplyVoucherDto {
  /** @example GIAM10 */
  @IsString()
  @MaxLength(30)
  code: string;
}

export class ChangeQuoteQuery {
  @IsString()
  newFlightId: string;

  /** Chặng cần đổi; bỏ trống = chặng đi */
  @IsOptional()
  @IsString()
  segmentId?: string;
}

export class ChangeDto {
  @IsString()
  newFlightId: string;

  @IsOptional()
  @IsString()
  segmentId?: string;
}

export class CancelDto {
  /** Xác nhận đã xem số tiền hoàn (FE bắt buộc gửi true sau khi hiển thị refund-quote) */
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

export class AdminBookingsQuery extends PagingQuery {
  @IsOptional()
  @IsString()
  pnr?: string;

  @IsOptional()
  @IsString()
  flightId?: string;

  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  @IsOptional()
  @IsString()
  email?: string;

  /** Ngày đặt từ (YYYY-MM-DD, giờ VN) */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Ngày đặt đến (YYYY-MM-DD, giờ VN) */
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class SalesQuery {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class VoucherDto {
  /** @example GIAM10 */
  @Matches(/^[A-Z0-9]{3,30}$/, { message: 'Mã gồm 3–30 chữ in hoa/số' })
  code: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsIn(['PERCENT', 'AMOUNT'])
  type: 'PERCENT' | 'AMOUNT';

  /** PERCENT: 1–100; AMOUNT: số tiền VND */
  @IsInt()
  @Min(1)
  value: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxDiscount?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minAmount?: number;

  @IsDateString()
  validFrom: string;

  @IsDateString()
  validTo: string;

  @IsInt()
  @Min(1)
  usageLimit: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class IdParam {
  @IsUUID()
  id: string;
}
