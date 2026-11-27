import { IsEmail, IsNotEmpty, IsString, Length, Matches, MinLength } from 'class-validator';

export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
export const VN_PHONE = /^(0|\+84)(3|5|7|8|9)\d{8}$/;

export class RegisterDto {
  /** @example khach@example.com */
  @IsEmail()
  email: string;

  /** Ít nhất 8 ký tự, có cả chữ và số. @example Matkhau123 */
  @Matches(PASSWORD_RULE, { message: 'Mật khẩu tối thiểu 8 ký tự, có cả chữ và số' })
  password: string;

  /** @example Nguyễn Văn An */
  @IsString()
  @Length(2, 100)
  fullName: string;

  /** Số điện thoại Việt Nam. @example 0912345678 */
  @Matches(VN_PHONE, { message: 'Số điện thoại không đúng định dạng Việt Nam' })
  phone: string;
}

export class LoginDto {
  /** @example admin@flightbooking.test */
  @IsEmail()
  email: string;

  /** @example Admin@12345 */
  @IsString()
  @IsNotEmpty()
  password: string;
}

export class RefreshDto {
  @IsString()
  @IsNotEmpty()
  refreshToken: string;
}

export class ForgotPasswordDto {
  @IsEmail()
  email: string;
}

export class ResetPasswordDto {
  @IsEmail()
  email: string;

  /** Mã OTP 6 số gửi qua email. */
  @Length(6, 6)
  otp: string;

  @Matches(PASSWORD_RULE, { message: 'Mật khẩu tối thiểu 8 ký tự, có cả chữ và số' })
  newPassword: string;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  currentPassword: string;

  @Matches(PASSWORD_RULE, { message: 'Mật khẩu tối thiểu 8 ký tự, có cả chữ và số' })
  newPassword: string;
}
