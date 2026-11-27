import { Injectable } from '@nestjs/common';
import { vnDayRange } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { RevenueQuery } from './payments.dto';

interface Row {
  period: string;
  count: number;
  amount: number;
}

/** P9 · UC30 Doanh thu theo ngày/tháng (giờ VN): tiền thu theo paid_at, tiền hoàn theo processed_at, thực thu = thu − hoàn. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async revenue(q: RevenueQuery) {
    const unit = q.groupBy === 'month' ? 'month' : 'day';
    const fmt = unit === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
    const start = q.from ? vnDayRange(q.from)[0] : new Date(Date.now() - 30 * 86400_000);
    const end = q.to ? vnDayRange(q.to)[1] : new Date(Date.now() + 86400_000);

    // unit/fmt chỉ nhận 2 giá trị cố định ở trên nên an toàn khi ghép chuỗi
    const paid = await this.prisma.$queryRawUnsafe<(Row & { purpose: string })[]>(
      `SELECT to_char(date_trunc('${unit}', paid_at + interval '7 hour'), '${fmt}') AS period, purpose::text AS purpose,
              count(*)::int AS count, sum(amount)::int AS amount
         FROM payments WHERE paid_at >= $1 AND paid_at < $2 AND status IN ('SUCCESS','REFUNDED')
        GROUP BY 1, 2`,
      start,
      end,
    );
    const refunded = await this.prisma.$queryRawUnsafe<Row[]>(
      `SELECT to_char(date_trunc('${unit}', processed_at + interval '7 hour'), '${fmt}') AS period,
              count(*)::int AS count, sum(amount)::int AS amount
         FROM refunds WHERE processed_at >= $1 AND processed_at < $2 AND status = 'PROCESSED'
        GROUP BY 1`,
      start,
      end,
    );

    type Agg = { payments: number; gross: number; bookingRevenue: number; changeRevenue: number; refunds: number; refunded: number; net: number };
    const blank = (): Agg => ({ payments: 0, gross: 0, bookingRevenue: 0, changeRevenue: 0, refunds: 0, refunded: 0, net: 0 });
    const periods = new Map<string, Agg>();
    const totals = blank();
    for (const r of paid) {
      for (const a of [periods.get(r.period) ?? blank(), totals]) {
        a.payments += r.count;
        a.gross += r.amount;
        if (r.purpose === 'CHANGE') a.changeRevenue += r.amount;
        else a.bookingRevenue += r.amount;
        a.net += r.amount;
        if (a !== totals) periods.set(r.period, a);
      }
    }
    for (const r of refunded) {
      for (const a of [periods.get(r.period) ?? blank(), totals]) {
        a.refunds += r.count;
        a.refunded += r.amount;
        a.net -= r.amount;
        if (a !== totals) periods.set(r.period, a);
      }
    }
    return {
      groupBy: unit,
      from: start,
      to: end,
      totals,
      data: [...periods.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, a]) => ({ period, ...a })),
    };
  }
}
