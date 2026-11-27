import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, notFound, RequestUser } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { AuthService, publicUser } from '../auth/auth.service';
import { ChangePasswordDto } from '../auth/auth.dto';
import { SavedPassengerDto, UpdateProfileDto } from './users.dto';

@ApiTags('Hồ sơ người dùng')
@ApiBearerAuth()
@Controller('api/users/me')
export class UsersController {
  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService) {}

  @Get()
  @ApiOperation({ summary: 'A5 · UC04 Xem hồ sơ' })
  async me(@CurrentUser() user: RequestUser) {
    const u = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!u) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');
    return publicUser(u);
  }

  @Patch()
  @ApiOperation({ summary: 'A6 · UC04 Cập nhật hồ sơ' })
  async update(@CurrentUser() user: RequestUser, @Body() dto: UpdateProfileDto) {
    return publicUser(await this.prisma.user.update({ where: { id: user.id }, data: dto }));
  }

  @Patch('password')
  @ApiOperation({ summary: 'A7 · UC04 Đổi mật khẩu (thu hồi mọi refresh token)' })
  changePassword(@CurrentUser() user: RequestUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user.id, dto);
  }

  @Get('saved-passengers')
  @ApiOperation({ summary: 'A8 · UC04 Danh sách hành khách lưu sẵn' })
  list(@CurrentUser() user: RequestUser) {
    return this.prisma.savedPassenger.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
  }

  @Post('saved-passengers')
  @ApiOperation({ summary: 'A8 · UC04 Thêm hành khách lưu sẵn' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SavedPassengerDto) {
    return this.prisma.savedPassenger.create({ data: { ...dto, dob: new Date(dto.dob), userId: user.id } });
  }

  @Put('saved-passengers/:id')
  @ApiOperation({ summary: 'A9 · UC04 Sửa hành khách lưu sẵn' })
  async updatePassenger(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: SavedPassengerDto) {
    await this.own(user.id, id);
    return this.prisma.savedPassenger.update({ where: { id }, data: { ...dto, dob: new Date(dto.dob) } });
  }

  @Delete('saved-passengers/:id')
  @ApiOperation({ summary: 'A9 · UC04 Xóa hành khách lưu sẵn' })
  async remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    await this.own(user.id, id);
    await this.prisma.savedPassenger.delete({ where: { id } });
    return { success: true };
  }

  private async own(userId: string, id: string) {
    const p = await this.prisma.savedPassenger.findUnique({ where: { id } });
    if (!p || p.userId !== userId) throw notFound('SAVED_PASSENGER_NOT_FOUND', 'Không tìm thấy hành khách');
  }
}
