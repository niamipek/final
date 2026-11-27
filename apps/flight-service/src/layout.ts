import { badRequest } from '@fb/common';

export interface SeatLayout {
  cabins: { cabin: 'ECONOMY' | 'BUSINESS'; fromRow: number; toRow: number; letters: string }[];
  /** Hàng đầu khoang phổ thông, xuống máy bay nhanh */
  front?: { rows: number[]; fee: number };
  /** Hàng cạnh lối thoát hiểm, rộng chân */
  exit?: { rows: number[]; fee: number };
}

export interface GeneratedSeat {
  seatNo: string;
  row: number;
  cabin: 'ECONOMY' | 'BUSINESS';
  seatType: 'STANDARD' | 'FRONT' | 'EXIT';
  extraFee: number;
}

/** Layout mẫu A321: Business hàng 1–3 kiểu 2-2, Economy hàng 4–30 kiểu 3-3, FRONT 4–5, EXIT 12–13. */
export const DEFAULT_LAYOUT: SeatLayout = {
  cabins: [
    { cabin: 'BUSINESS', fromRow: 1, toRow: 3, letters: 'ACDF' },
    { cabin: 'ECONOMY', fromRow: 4, toRow: 30, letters: 'ABCDEF' },
  ],
  front: { rows: [4, 5], fee: 80_000 },
  exit: { rows: [12, 13], fee: 120_000 },
};

export function validateLayout(layout: SeatLayout) {
  if (!layout?.cabins?.length) throw badRequest('INVALID_SEAT_LAYOUT', 'seatLayout phải có ít nhất một khoang');
  for (const c of layout.cabins) {
    if (!['ECONOMY', 'BUSINESS'].includes(c.cabin) || !(c.fromRow >= 1) || !(c.toRow >= c.fromRow) || !/^[A-K]+$/.test(c.letters ?? '')) {
      throw badRequest('INVALID_SEAT_LAYOUT', `Khoang ${c.cabin} không hợp lệ`);
    }
  }
}

export function generateSeats(layout: SeatLayout): GeneratedSeat[] {
  validateLayout(layout);
  const seats: GeneratedSeat[] = [];
  for (const c of layout.cabins) {
    for (let row = c.fromRow; row <= c.toRow; row++) {
      for (const letter of c.letters) {
        let seatType: GeneratedSeat['seatType'] = 'STANDARD';
        let extraFee = 0;
        if (c.cabin === 'ECONOMY' && layout.exit?.rows.includes(row)) {
          seatType = 'EXIT';
          extraFee = layout.exit.fee;
        } else if (c.cabin === 'ECONOMY' && layout.front?.rows.includes(row)) {
          seatType = 'FRONT';
          extraFee = layout.front.fee;
        }
        seats.push({ seatNo: `${row}${letter}`, row, cabin: c.cabin, seatType, extraFee });
      }
    }
  }
  return seats;
}

export function cabinTotals(seats: GeneratedSeat[]) {
  const totals = new Map<'ECONOMY' | 'BUSINESS', number>();
  for (const s of seats) totals.set(s.cabin, (totals.get(s.cabin) ?? 0) + 1);
  return [...totals.entries()].map(([cabin, total]) => ({ cabin, total }));
}
