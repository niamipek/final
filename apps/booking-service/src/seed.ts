import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** Mã giảm giá mẫu cho demo (chỉ tạo khi bảng vouchers rỗng; tắt bằng SEED_DEMO_DATA=false). */
@Injectable()
export class VoucherSeeder implements OnApplicationBootstrap {
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    if (process.env.SEED_DEMO_DATA === 'false' || (await this.prisma.voucher.count())) return;
    const from = new Date();
    const to = new Date(Date.now() + 90 * 86400_000);
    await this.prisma.voucher.createMany({
      data: [
        { code: 'GIAM10', description: 'Giảm 10% tiền vé, tối đa 200.000đ', type: 'PERCENT', value: 10, maxDiscount: 200_000, minAmount: 0, validFrom: from, validTo: to, usageLimit: 1000 },
        { code: 'GIAM50K', description: 'Giảm 50.000đ cho đơn từ 1.000.000đ', type: 'AMOUNT', value: 50_000, minAmount: 1_000_000, validFrom: from, validTo: to, usageLimit: 500 },
        { code: 'MOTLAN', description: 'Mã chỉ dùng 1 lần (demo hết lượt)', type: 'AMOUNT', value: 100_000, minAmount: 0, validFrom: from, validTo: to, usageLimit: 1 },
      ],
    });
    new Logger('VoucherSeeder').log('seeded demo vouchers');
  }
}
