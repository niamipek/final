import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { cabinTotals, DEFAULT_LAYOUT, generateSeats, SeatLayout } from './layout';

/**
 * Dữ liệu mẫu cho demo (chạy một lần khi bảng airports rỗng, tắt bằng SEED_DEMO_DATA=false):
 * 10 sân bay nội địa, 3 hãng, 18 máy bay, 4 gói giá, 6 dịch vụ bổ trợ,
 * 8 tuyến × 3 chuyến/ngày × 21 ngày, bắt đầu từ hôm nay (có chuyến gần để thử check-in).
 */
const AIRPORTS = [
  ['SGN', 'Sân bay quốc tế Tân Sơn Nhất', 'TP. Hồ Chí Minh'],
  ['HAN', 'Sân bay quốc tế Nội Bài', 'Hà Nội'],
  ['DAD', 'Sân bay quốc tế Đà Nẵng', 'Đà Nẵng'],
  ['CXR', 'Sân bay quốc tế Cam Ranh', 'Nha Trang'],
  ['PQC', 'Sân bay quốc tế Phú Quốc', 'Phú Quốc'],
  ['HPH', 'Sân bay quốc tế Cát Bi', 'Hải Phòng'],
  ['VCA', 'Sân bay quốc tế Cần Thơ', 'Cần Thơ'],
  ['HUI', 'Sân bay quốc tế Phú Bài', 'Huế'],
  ['VII', 'Sân bay quốc tế Vinh', 'Vinh'],
  ['DLI', 'Sân bay Liên Khương', 'Đà Lạt'],
];

const AIRLINES = [
  { code: 'VN', ticketPrefix: '738', name: 'Vietnam Airlines' },
  { code: 'VJ', ticketPrefix: '978', name: 'Vietjet Air' },
  { code: 'QH', ticketPrefix: '926', name: 'Bamboo Airways' },
];

/** Gói giá theo PLAN.md §3.3 (phần trăm phí hoàn là giả định của đồ án). */
const FARE_FAMILIES = [
  { code: 'ECO_SAVER', cabin: 'ECONOMY', name: 'Phổ thông Siêu tiết kiệm', carryOnKg: 7, checkedKg: 0, changeable: false, changeFee: 0, refundable: false, refundFeePct: 100, freeSeatSelection: 'NONE', standardSeatFee: 50_000, sortOrder: 1 },
  { code: 'ECO_STANDARD', cabin: 'ECONOMY', name: 'Phổ thông Tiêu chuẩn', carryOnKg: 7, checkedKg: 20, changeable: true, changeFee: 350_000, refundable: true, refundFeePct: 30, freeSeatSelection: 'STANDARD', standardSeatFee: 0, sortOrder: 2 },
  { code: 'ECO_FLEX', cabin: 'ECONOMY', name: 'Phổ thông Linh hoạt', carryOnKg: 7, checkedKg: 30, changeable: true, changeFee: 0, refundable: true, refundFeePct: 10, freeSeatSelection: 'ALL', standardSeatFee: 0, sortOrder: 3 },
  { code: 'BUSINESS', cabin: 'BUSINESS', name: 'Thương gia', carryOnKg: 14, checkedKg: 40, changeable: true, changeFee: 0, refundable: true, refundFeePct: 10, freeSeatSelection: 'ALL', standardSeatFee: 0, sortOrder: 4 },
] as const;

const ANCILLARIES = [
  { code: 'BAG10', type: 'BAGGAGE', name: 'Hành lý ký gửi thêm 10kg', weightKg: 10, price: 160_000 },
  { code: 'BAG20', type: 'BAGGAGE', name: 'Hành lý ký gửi thêm 20kg', weightKg: 20, price: 250_000 },
  { code: 'BAG30', type: 'BAGGAGE', name: 'Hành lý ký gửi thêm 30kg', weightKg: 30, price: 350_000 },
  { code: 'MEAL_PHO', type: 'MEAL', name: 'Suất ăn: Phở bò', price: 80_000 },
  { code: 'MEAL_COMBO', type: 'MEAL', name: 'Suất ăn: Cơm gà + nước', price: 100_000 },
  { code: 'MEAL_VEG', type: 'MEAL', name: 'Suất ăn chay', price: 80_000 },
] as const;

/** [điểm đi, điểm đến, phút bay, giá SAVER cơ sở] */
const ROUTES: [string, string, number, number][] = [
  ['SGN', 'HAN', 130, 1_190_000],
  ['HAN', 'SGN', 130, 1_190_000],
  ['SGN', 'DAD', 80, 790_000],
  ['DAD', 'SGN', 80, 790_000],
  ['HAN', 'DAD', 80, 790_000],
  ['DAD', 'HAN', 80, 790_000],
  ['SGN', 'PQC', 60, 590_000],
  ['PQC', 'SGN', 60, 590_000],
];
/** Giờ cất cánh (giờ Việt Nam) của 3 chuyến mỗi ngày */
const SLOTS = [6, 12, 19];
const DAYS = 21;

@Injectable()
export class DemoSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger('DemoSeeder');
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    if (process.env.SEED_DEMO_DATA === 'false') return;
    if (await this.prisma.airport.count()) return;
    const started = Date.now();

    await this.prisma.airport.createMany({ data: AIRPORTS.map(([code, name, city]) => ({ code, name, city })) });
    await this.prisma.fareFamily.createMany({ data: FARE_FAMILIES.map((f) => ({ ...f })) });
    await this.prisma.ancillaryCatalog.createMany({ data: ANCILLARIES.map((a) => ({ ...a })) });
    const airlines: any[] = [];
    for (const a of AIRLINES) airlines.push(await this.prisma.airline.create({ data: a }));

    // 18 máy bay: mỗi máy bay bay đúng 1 chuyến mỗi ngày (theo tuyến × khung giờ), nên không trùng lịch.
    const aircrafts: any[] = [];
    for (let i = 0; i < ROUTES.length * SLOTS.length; i++) {
      const airline = airlines[i % airlines.length];
      aircrafts.push(
        await this.prisma.aircraft.create({
          data: { registration: `VN-A${600 + i}`, model: 'Airbus A321', airlineId: airline.id, seatLayout: DEFAULT_LAYOUT as any },
        }),
      );
    }
    const seats = generateSeats(DEFAULT_LAYOUT as SeatLayout);
    const totals = cabinTotals(seats);

    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    for (let day = 0; day < DAYS; day++) {
      const date = new Date(new Date(`${today}T00:00:00+07:00`).getTime() + day * 86400_000);
      const flights: { data: any; fares: { fareFamilyCode: string; price: number }[] }[] = [];
      for (let r = 0; r < ROUTES.length; r++) {
        const [from, to, minutes, base] = ROUTES[r];
        for (let s = 0; s < SLOTS.length; s++) {
          const idx = r * SLOTS.length + s;
          const aircraft = aircrafts[idx];
          const airline = airlines[idx % airlines.length];
          const departAt = new Date(date.getTime() + SLOTS[s] * 3600_000);
          if (departAt.getTime() < Date.now() + 60 * 60_000) continue;
          // Giá dao động theo khung giờ và ngày để kết quả tìm kiếm có thứ tự giá khác nhau.
          const saver = Math.round((base * (1 + ((day * 7 + s * 13 + r * 5) % 9) / 20)) / 10_000) * 10_000;
          flights.push({
            data: {
              flightNo: `${airline.code}${200 + r * 10 + s}`,
              airlineId: airline.id,
              aircraftId: aircraft.id,
              originCode: from,
              destinationCode: to,
              departAt,
              arriveAt: new Date(departAt.getTime() + minutes * 60_000),
            },
            fares: [
              { fareFamilyCode: 'ECO_SAVER', price: saver },
              { fareFamilyCode: 'ECO_STANDARD', price: saver + 400_000 },
              { fareFamilyCode: 'ECO_FLEX', price: saver + 900_000 },
              { fareFamilyCode: 'BUSINESS', price: saver * 3 + 1_500_000 },
            ],
          });
        }
      }
      await this.prisma.$transaction(async (tx) => {
        for (const f of flights) {
          const created = await tx.flight.create({ data: f.data });
          await tx.cabinInventory.createMany({ data: totals.map((t) => ({ flightId: created.id, ...t })) });
          await tx.flightFare.createMany({ data: f.fares.map((fa) => ({ flightId: created.id, ...fa })) });
          await tx.flightSeat.createMany({ data: seats.map((st) => ({ flightId: created.id, ...st })) });
        }
      }, { timeout: 120_000 });
    }
    this.logger.log(`seeded demo data in ${Date.now() - started}ms`);
  }
}
