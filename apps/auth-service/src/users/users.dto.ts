import { IsDateString, IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { VN_PHONE } from '../auth/auth.dto';

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @Length(2, 100)
  fullName?: string;

  @IsOptional()
  @Matches(VN_PHONE, { message: 'Số điện thoại không đúng định dạng Việt Nam' })
  phone?: string;
}

export class SavedPassengerDto {
  /** ADT / CHD / INF */
  @IsIn(['ADT', 'CHD', 'INF'])
  type: string;

  /** @example Nguyễn Văn An */
  @IsString()
  @Length(2, 100)
  fullName: string;

  /** @example 1995-05-20 */
  @IsDateString()
  dob: string;

  @IsIn(['MALE', 'FEMALE'])
  gender: string;

  /** CCCD / hộ chiếu (INF có thể bỏ trống). */
  @IsOptional()
  @IsString()
  @Length(6, 20)
  idNumber?: string;
}

export class UserStatusDto {
  @IsIn(['ACTIVE', 'LOCKED'])
  status: 'ACTIVE' | 'LOCKED';
}

export class UserRoleDto {
  @IsIn(['CUSTOMER', 'ADMIN'])
  role: 'CUSTOMER' | 'ADMIN';
}

export class ListUsersQuery {
  @IsOptional()
  @IsIn(['CUSTOMER', 'ADMIN'])
  role?: 'CUSTOMER' | 'ADMIN';

  @IsOptional()
  @IsIn(['ACTIVE', 'LOCKED'])
  status?: 'ACTIVE' | 'LOCKED';

  /** Tìm theo email hoặc họ tên. */
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  page?: number;

  @IsOptional()
  limit?: number;
}
