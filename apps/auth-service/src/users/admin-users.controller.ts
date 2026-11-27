import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard, badRequest, CurrentUser, notFound, paging, RequestUser } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { publicUser } from '../auth/auth.service';
import { ListUsersQuery, UserRoleDto, UserStatusDto } from './users.dto';

@ApiTags('Admin · Người dùng')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('api/admin/users')
export class AdminUsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'A12 · UC06 Danh sách user (lọc theo role, trạng thái)' })
  async list(@Query() q: ListUsersQuery) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const where = {
      ...(q.role ? { role: q.role } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? {
            OR: [
              { email: { contains: q.q, mode: 'insensitive' as const } },
              { fullName: { contains: q.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, skip, take, orderBy: { createdAt: 'desc' } }),
      this.prisma.user.count({ where }),
    ]);
    return { data: rows.map(publicUser), meta: { page, limit, total } };
  }

  @Get(':id')
  @ApiOperation({ summary: 'A13 · UC06 Chi tiết user' })
  async get(@Param('id') id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, include: { savedPassengers: true } });
    if (!u) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');
    return { ...publicUser(u), savedPassengers: u.savedPassengers };
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'A14 · UC06 Khóa / mở khóa tài khoản (khóa thì thu hồi refresh token)' })
  async status(@CurrentUser() admin: RequestUser, @Param('id') id: string, @Body() dto: UserStatusDto) {
    if (admin.id === id) throw badRequest('CANNOT_CHANGE_SELF', 'Không thể tự khóa tài khoản của mình');
    await this.ensure(id);
    const user = await this.prisma.$transaction(async (tx) => {
      if (dto.status === 'LOCKED') {
        await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      return tx.user.update({ where: { id }, data: { status: dto.status } });
    });
    return publicUser(user);
  }

  @Patch(':id/role')
  @ApiOperation({ summary: 'A15 · UC06 Gán role' })
  async role(@CurrentUser() admin: RequestUser, @Param('id') id: string, @Body() dto: UserRoleDto) {
    if (admin.id === id) throw badRequest('CANNOT_CHANGE_SELF', 'Không thể tự đổi role của mình');
    await this.ensure(id);
    return publicUser(await this.prisma.user.update({ where: { id }, data: { role: dto.role } }));
  }

  private async ensure(id: string) {
    if (!(await this.prisma.user.findUnique({ where: { id } }))) throw notFound('USER_NOT_FOUND', 'Không tìm thấy người dùng');
  }
}
