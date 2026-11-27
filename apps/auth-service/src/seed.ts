import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from './prisma.service';

/** Tạo sẵn tài khoản admin từ ADMIN_EMAIL / ADMIN_PASSWORD nếu chưa có. */
@Injectable()
export class AdminSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger('AdminSeeder');
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    const email = process.env.ADMIN_EMAIL?.toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) return;
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) return;
    await this.prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(password, 10), fullName: 'Quản trị viên', role: 'ADMIN' },
    });
    this.logger.log(`seeded admin ${email}`);
  }
}
