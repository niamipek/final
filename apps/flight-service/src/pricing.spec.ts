import { paxFares, quote, roundVnd } from './pricing';

describe('pricing (PLAN §3.3): giá gói × hệ số khách + thuế/phí', () => {
  afterEach(() => {
    delete process.env.PAX_FACTORS;
    delete process.env.PAX_TAXES;
  });

  it('hệ số ADT 1.0, CHD 0.9, INF 0.1; thuế ADT/CHD 120.000, INF 0', () => {
    const f = paxFares(1_200_000);
    expect(f.ADT).toEqual({ fare: 1_200_000, tax: 120_000, total: 1_320_000, factor: 1 });
    expect(f.CHD).toEqual({ fare: 1_080_000, tax: 120_000, total: 1_200_000, factor: 0.9 });
    expect(f.INF).toEqual({ fare: 120_000, tax: 0, total: 120_000, factor: 0.1 });
  });

  it('làm tròn giá sau hệ số đến nghìn đồng', () => {
    expect(roundVnd(1_234_499)).toBe(1_234_000);
    expect(roundVnd(1_234_500)).toBe(1_235_000);
    expect(paxFares(1_315_000).CHD.fare).toBe(1_184_000); // 1.183.500 → 1.184.000
  });

  it('booking mẫu 2 ADT + 1 CHD + 1 INF = 3.960.000', () => {
    const q = quote(1_200_000, { adults: 2, children: 1, infants: 1 });
    expect(q.fareTotal).toBe(3_600_000);
    expect(q.taxTotal).toBe(360_000);
    expect(q.total).toBe(3_960_000);
    expect(q.lines.map((l) => [l.type, l.count, l.subtotal])).toEqual([
      ['ADT', 2, 2_640_000],
      ['CHD', 1, 1_200_000],
      ['INF', 1, 120_000],
    ]);
  });

  it('bỏ dòng loại khách có số lượng 0', () => {
    expect(quote(1_000_000, { adults: 1, children: 0, infants: 0 }).lines).toHaveLength(1);
  });

  it('hệ số và thuế ghi đè được qua env (chặng quốc tế CHD 0.75)', () => {
    process.env.PAX_FACTORS = '{"CHD":0.75}';
    process.env.PAX_TAXES = '{"ADT":200000}';
    const f = paxFares(1_000_000);
    expect(f.CHD.fare).toBe(750_000);
    expect(f.ADT.tax).toBe(200_000);
    expect(f.INF.factor).toBe(0.1);
  });

  it('env sai định dạng thì dùng giá trị mặc định', () => {
    process.env.PAX_FACTORS = 'not json';
    expect(paxFares(1_000_000).CHD.factor).toBe(0.9);
  });
});
