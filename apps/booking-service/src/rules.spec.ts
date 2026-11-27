import {
  ageAt,
  changeQuote,
  checkinWindow,
  FareRule,
  generatePnr,
  isCheckinOpen,
  mask,
  PaxFares,
  PNR_ALPHABET,
  refundQuote,
  seatFee,
  validateItinerary,
  validatePassengers,
  voucherDiscount,
} from './rules';

const H = 3600_000;
const D = 24 * H;
const at = (iso: string) => new Date(iso);

/** Lấy danh sách lỗi của AppException INVALID_PASSENGERS (rỗng nếu hợp lệ). */
function passengerErrors(fn: () => void): string[] {
  try {
    fn();
    return [];
  } catch (e: any) {
    const body = e.getResponse();
    expect(body.errorCode).toBe('INVALID_PASSENGERS');
    return body.details as string[];
  }
}

const STANDARD: FareRule = {
  code: 'ECO_STANDARD',
  name: 'Phổ thông Tiêu chuẩn',
  cabin: 'ECONOMY',
  carryOnKg: 7,
  checkedKg: 20,
  changeable: true,
  changeFee: 350_000,
  refundable: true,
  refundFeePct: 30,
  freeSeatSelection: 'STANDARD',
  standardSeatFee: 0,
};

describe('PNR', () => {
  it('6 ký tự, không có 0 O 1 I', () => {
    for (let i = 0; i < 200; i++) {
      const p = generatePnr();
      expect(p).toMatch(/^[A-Z2-9]{6}$/);
      expect(p).not.toMatch(/[0O1I]/);
      expect([...p].every((c) => PNR_ALPHABET.includes(c))).toBe(true);
    }
  });
});

describe('ageAt', () => {
  it('chưa tới sinh nhật trong năm thì chưa tăng tuổi', () => {
    expect(ageAt('2014-12-10', '2026-12-09')).toBe(11);
    expect(ageAt('2014-12-10', '2026-12-10')).toBe(12);
  });
});

describe('validatePassengers (PLAN §3.3)', () => {
  const dep = [at('2026-12-10T01:00:00Z')];
  const adt = (name = 'Nguyen An', dob = '1990-01-01') => ({ type: 'ADT' as const, fullName: name, dob, idNumber: '001090000001' });

  it('booking mẫu 2 ADT + CHD + INF hợp lệ', () => {
    expect(
      passengerErrors(() =>
        validatePassengers(
          [adt(), adt('Tran Binh'), { type: 'CHD', fullName: 'Chi', dob: '2018-05-01' }, { type: 'INF', fullName: 'Dung', dob: '2026-02-01', accompanyingAdultIndex: 1 }],
          dep,
        ),
      ),
    ).toEqual([]);
  });

  it('cần ít nhất 1 ADT, tối đa 9 ADT+CHD, INF ≤ ADT', () => {
    expect(passengerErrors(() => validatePassengers([{ type: 'CHD', fullName: 'Chi', dob: '2018-05-01' }], dep)).join()).toMatch(/ít nhất 1 người lớn/);
    const ten = Array.from({ length: 10 }, (_, i) => adt(`Khach ${i}`));
    expect(passengerErrors(() => validatePassengers(ten, dep)).join()).toMatch(/Tối đa 9/);
    const infs = [adt(), { type: 'INF' as const, fullName: 'A', dob: '2026-01-01', accompanyingAdultIndex: 0 }, { type: 'INF' as const, fullName: 'B', dob: '2026-01-01', accompanyingAdultIndex: 0 }];
    expect(passengerErrors(() => validatePassengers(infs, dep)).join()).toMatch(/không được vượt số người lớn/);
  });

  it('ADT phải ≥ 12 tuổi và có giấy tờ; CHD 2–11 tuổi, tính tại ngày bay chặng đầu', () => {
    expect(passengerErrors(() => validatePassengers([adt('Nho', '2015-01-01')], dep)).join()).toMatch(/từ 12 tuổi/);
    expect(passengerErrors(() => validatePassengers([{ type: 'ADT', fullName: 'No Id', dob: '1990-01-01' }], dep)).join()).toMatch(/giấy tờ/);
    // Tròn 12 tuổi đúng ngày bay → không còn là CHD
    expect(passengerErrors(() => validatePassengers([adt(), { type: 'CHD', fullName: 'Lon', dob: '2014-12-10' }], dep)).join()).toMatch(/2 đến 11/);
    expect(passengerErrors(() => validatePassengers([adt(), { type: 'CHD', fullName: 'Vua', dob: '2014-12-11' }], dep))).toEqual([]);
  });

  it('INF tính tuổi theo TỪNG chặng: đủ 2 tuổi ở chặng về thì lỗi', () => {
    const roundTrip = [at('2026-12-10T01:00:00Z'), at('2026-12-20T01:00:00Z')];
    const inf = { type: 'INF' as const, fullName: 'Be', dob: '2024-12-15', accompanyingAdultIndex: 0 };
    expect(passengerErrors(() => validatePassengers([adt(), inf], [roundTrip[0]]))).toEqual([]);
    expect(passengerErrors(() => validatePassengers([adt(), inf], roundTrip)).join()).toMatch(/2026-12-20/);
  });

  it('INF phải từ 7 ngày tuổi và mỗi ADT chỉ bế 1 INF', () => {
    expect(passengerErrors(() => validatePassengers([adt(), { type: 'INF', fullName: 'So sinh', dob: '2026-12-05', accompanyingAdultIndex: 0 }], dep)).join()).toMatch(/7 ngày/);
    const twoOnOne = [adt(), adt('B'), { type: 'INF' as const, fullName: 'X', dob: '2026-01-01', accompanyingAdultIndex: 0 }, { type: 'INF' as const, fullName: 'Y', dob: '2026-01-01', accompanyingAdultIndex: 0 }];
    expect(passengerErrors(() => validatePassengers(twoOnOne, dep)).join()).toMatch(/chỉ đi kèm một em bé/);
  });
});

describe('validateItinerary', () => {
  const out = { direction: 'OUT' as const, origin: 'HAN', destination: 'SGN', departAt: at('2026-12-10T01:00:00Z'), arriveAt: at('2026-12-10T03:10:00Z'), flightId: 'a' };
  it('chiều về phải ngược tuyến và bay sau khi chiều đi hạ cánh', () => {
    expect(() => validateItinerary([out, { ...out, direction: 'IN', origin: 'SGN', destination: 'HAN', departAt: at('2026-12-12T01:00:00Z'), arriveAt: at('2026-12-12T03:00:00Z'), flightId: 'b' }])).not.toThrow();
    expect(() => validateItinerary([out, { ...out, direction: 'IN', origin: 'SGN', destination: 'DAD', flightId: 'b' }])).toThrow(/ngược chiều/);
    expect(() => validateItinerary([out, { ...out, direction: 'IN', origin: 'SGN', destination: 'HAN', departAt: at('2026-12-10T02:00:00Z'), flightId: 'b' }])).toThrow(/sau khi chặng đi hạ cánh/);
  });
});

describe('seatFee (UC10)', () => {
  it('SAVER: ghế thường mất phí cơ bản; STANDARD: ghế thường miễn phí; FLEX: miễn phí mọi ghế', () => {
    expect(seatFee({ freeSeatSelection: 'NONE', standardSeatFee: 50_000 }, 'STANDARD', 0)).toBe(50_000);
    expect(seatFee({ freeSeatSelection: 'NONE', standardSeatFee: 50_000 }, 'EXIT', 120_000)).toBe(120_000);
    expect(seatFee({ freeSeatSelection: 'STANDARD', standardSeatFee: 0 }, 'STANDARD', 0)).toBe(0);
    expect(seatFee({ freeSeatSelection: 'STANDARD', standardSeatFee: 0 }, 'FRONT', 80_000)).toBe(80_000);
    expect(seatFee({ freeSeatSelection: 'ALL', standardSeatFee: 0 }, 'EXIT', 120_000)).toBe(0);
  });
});

describe('voucherDiscount (UC16)', () => {
  it('GIAM10 trên 3.960.000 bị chặn ở mức tối đa 200.000', () => {
    expect(voucherDiscount({ type: 'PERCENT', value: 10, maxDiscount: 200_000, minAmount: 0 }, 3_960_000)).toBe(200_000);
  });
  it('làm tròn xuống nghìn đồng, không vượt tiền vé, đơn tối thiểu', () => {
    expect(voucherDiscount({ type: 'PERCENT', value: 10, maxDiscount: null, minAmount: 0 }, 1_234_567)).toBe(123_000);
    expect(voucherDiscount({ type: 'AMOUNT', value: 500_000, maxDiscount: null, minAmount: 0 }, 300_000)).toBe(300_000);
    expect(voucherDiscount({ type: 'AMOUNT', value: 50_000, maxDiscount: null, minAmount: 1_000_000 }, 999_000)).toBe(0);
  });
});

describe('refundQuote (UC18) với booking mẫu HUONG_DAN_DOC_CODE §3.7', () => {
  // 2 ADT (1.200.000 + 120.000), CHD (1.080.000 + 120.000), INF (120.000 + 0); ghế 200k, dịch vụ 330k, voucher 200k
  const lines = [
    { fare: 1_200_000, tax: 120_000 },
    { fare: 1_200_000, tax: 120_000 },
    { fare: 1_080_000, tax: 120_000 },
    { fare: 120_000, tax: 0 },
  ];
  const extras = { seats: 200_000, ancillaries: 330_000, discount: 200_000 };
  const purchased = at('2026-12-01T00:00:00Z');
  const seg = (rule: Partial<FareRule> = {}) => [{ departAt: at('2026-12-06T00:00:00Z'), rule: { ...STANDARD, ...rule }, lines }];

  it('ân hạn 24h: hoàn 100% giá vé + thuế − voucher = 3.760.000', () => {
    const q = refundQuote(purchased, seg(), extras, new Date(purchased.getTime() + 3 * H));
    expect(q.rule).toBe('GRACE_24H');
    expect(q.refundAmount).toBe(3_760_000);
    expect(q.nonRefundable).toEqual({ seats: 200_000, ancillaries: 330_000 });
  });

  it('sau 24h, STANDARD phí 30%: 2.520.000 + 360.000 − 200.000 = 2.680.000', () => {
    const q = refundQuote(purchased, seg(), extras, new Date(purchased.getTime() + 3 * D));
    expect(q.rule).toBe('FARE_RULE');
    expect(q.fareRefund).toBe(2_520_000);
    expect(q.refundAmount).toBe(2_680_000);
  });

  it('gói không hoàn (SAVER): chỉ hoàn thuế 360.000, không trừ voucher vào thuế', () => {
    const q = refundQuote(purchased, seg({ refundable: false }), extras, new Date(purchased.getTime() + 3 * D));
    expect(q.refundAmount).toBe(360_000);
    expect(q.discountDeducted).toBe(0);
  });

  it('trong 24h nhưng chuyến còn ≤ 24h nữa bay: không được ân hạn', () => {
    const near = [{ departAt: at('2026-12-01T20:00:00Z'), rule: STANDARD, lines }];
    expect(refundQuote(purchased, near, extras, new Date(purchased.getTime() + H)).rule).toBe('FARE_RULE');
  });
});

describe('changeQuote (UC33) với booking mẫu §3.9', () => {
  const fares = (base: number): PaxFares => ({
    ADT: { fare: base, tax: 120_000, total: base + 120_000 },
    CHD: { fare: base * 0.9, tax: 120_000, total: base * 0.9 + 120_000 },
    INF: { fare: base * 0.1, tax: 0, total: base * 0.1 },
  });
  const input = {
    rule: STANDARD,
    oldDepartAt: at('2026-12-10T01:00:00Z'),
    oldBasePrice: 1_200_000,
    newBasePrice: 1_400_000,
    oldPaxFares: fares(1_200_000),
    newPaxFares: fares(1_400_000),
    paxTypes: ['ADT', 'ADT', 'CHD', 'INF'] as const,
    cutoffHours: 3,
  };
  const now = at('2026-12-05T00:00:00Z');

  it('chênh lệch 600.000 + phí 350.000 × 3 khách có ghế = 1.650.000', () => {
    expect(changeQuote({ ...input, paxTypes: [...input.paxTypes] }, now)).toEqual({ fareDiff: 600_000, changeFee: 1_050_000, amount: 1_650_000 });
  });
  it('từ chối: gói không cho đổi, giá mới thấp hơn, sát giờ bay', () => {
    expect(() => changeQuote({ ...input, paxTypes: ['ADT'], rule: { ...STANDARD, changeable: false } }, now)).toThrow(/không cho phép/);
    expect(() => changeQuote({ ...input, paxTypes: ['ADT'], newBasePrice: 1_000_000 }, now)).toThrow(/bằng hoặc cao hơn/);
    expect(() => changeQuote({ ...input, paxTypes: ['ADT'] }, new Date(input.oldDepartAt.getTime() - 2 * H))).toThrow(/ít nhất 3h/);
  });
});

describe('check-in (UC21)', () => {
  const dep = at('2026-12-10T01:00:00Z');
  it('mở 24h, đóng 1h trước giờ bay', () => {
    const w = checkinWindow(dep);
    expect(w.opensAt.toISOString()).toBe('2026-12-09T01:00:00.000Z');
    expect(w.closesAt.toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(isCheckinOpen(dep, new Date(dep.getTime() - 25 * H))).toBe(false);
    expect(isCheckinOpen(dep, new Date(dep.getTime() - 5 * H))).toBe(true);
    expect(isCheckinOpen(dep, new Date(dep.getTime() - 30 * 60_000))).toBe(false);
  });
});

describe('mask', () => {
  it('chỉ hiện 3 ký tự cuối', () => {
    expect(mask('0912345678')).toBe('*******678');
    expect(mask(null)).toBeNull();
  });
});
