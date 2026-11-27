import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';

export class CreatePaymentDto {
  @IsUUID()
  bookingId: string;

  /** Có khi thanh toán tiền đổi chuyến (UC33) */
  @IsOptional()
  @IsUUID()
  changeId?: string;

  /** Chọn sẵn ngân hàng trên cổng VNPay, ví dụ NCB (thẻ test sandbox) */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9]{2,20}$/)
  bankCode?: string;

  @IsOptional()
  @IsIn(['vn', 'en'])
  locale?: 'vn' | 'en';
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

const PAYMENT_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'EXPIRED', 'REFUNDED'] as const;
const REFUND_STATUSES = ['PENDING', 'PROCESSING', 'PROCESSED', 'FAILED'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class AdminPaymentsQuery extends PagingQuery {
  @IsOptional()
  @IsIn(PAYMENT_STATUSES)
  status?: (typeof PAYMENT_STATUSES)[number];

  @IsOptional()
  @IsString()
  bookingId?: string;

  @IsOptional()
  @IsString()
  pnr?: string;

  @IsOptional()
  @IsString()
  txnRef?: string;

  @ApiPropertyOptional({ description: 'Ngày tạo từ (YYYY-MM-DD, giờ VN)' })
  @IsOptional()
  @Matches(DATE)
  from?: string;

  @ApiPropertyOptional({ description: 'Ngày tạo đến (YYYY-MM-DD, giờ VN)' })
  @IsOptional()
  @Matches(DATE)
  to?: string;
}

export class AdminRefundsQuery extends PagingQuery {
  @IsOptional()
  @IsIn(REFUND_STATUSES)
  status?: (typeof REFUND_STATUSES)[number];

  @IsOptional()
  @IsString()
  bookingId?: string;
}

export class RevenueQuery {
  @IsOptional()
  @IsIn(['day', 'month'])
  groupBy?: 'day' | 'month';

  @ApiPropertyOptional({ description: 'YYYY-MM-DD (giờ VN), mặc định 30 ngày trước' })
  @IsOptional()
  @Matches(DATE)
  from?: string;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD (giờ VN), mặc định hôm nay' })
  @IsOptional()
  @Matches(DATE)
  to?: string;
}
