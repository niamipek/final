import { useEffect, useRef, useState } from 'react';
import { cx } from './ui';

/**
 * Ô ngày hiển thị dd/mm/yyyy, không phụ thuộc ngôn ngữ trình duyệt (ô type=date gốc
 * hiện mm/dd/yyyy trên trình duyệt tiếng Anh, dễ chọn nhầm ngày).
 * value/onChange vẫn dùng YYYY-MM-DD như cũ. Nút lịch mở bộ chọn ngày gốc của trình duyệt.
 */

const isoToVn = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

function vnToIso(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const [, d, mo, y] = m;
  const dt = new Date(Date.UTC(+y, +mo - 1, +d));
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +mo - 1 || dt.getUTCDate() !== +d) return null;
  return `${y}-${mo}-${d}`;
}

/** Tự chèn dấu "/" khi gõ: 06122026 → 06/12/2026 */
function mask(raw: string) {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

interface DateInputProps {
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  /** Không viền (ô nằm trong khung tìm chuyến của trang chủ). */
  bare?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
}

const CalendarIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
    <rect x="2" y="3" width="12" height="11" />
    <path d="M2 6.5h12M5 1.5v3M11 1.5v3" />
  </svg>
);

export function DateInput({ value, onChange, min, max, required, disabled, invalid, bare, className, id, ...rest }: DateInputProps) {
  const [text, setText] = useState(isoToVn(value));
  const native = useRef<HTMLInputElement>(null);
  const emitted = useRef(value);

  // Đồng bộ khi giá trị đổi từ bên ngoài (chọn hành khách đã lưu, chọn trên lịch, reset form…),
  // bỏ qua giá trị do chính ô này vừa gửi lên để không xóa phần đang gõ dở.
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setText(isoToVn(value));
    }
  }, [value]);

  const emit = (iso: string) => {
    emitted.current = iso;
    onChange(iso);
  };

  const typed = (raw: string) => {
    const t = mask(raw);
    setText(t);
    const iso = t === '' ? '' : vnToIso(t) ?? '';
    if (iso !== value) emit(iso);
  };

  const openPicker = () => {
    const el = native.current;
    if (!el || disabled) return;
    try {
      el.showPicker();
    } catch {
      el.focus();
      el.click();
    }
  };

  const outOfRange = !!value && ((min && value < min) || (max && value > max));

  return (
    <div className={cx('relative flex items-center', className)}>
      <input
        id={id}
        aria-label={rest['aria-label']}
        type="text"
        inputMode="numeric"
        placeholder="dd/mm/yyyy"
        autoComplete="off"
        className={cx(bare ? 'w-full bg-transparent pr-8 outline-none' : 'input pr-9', 'num')}
        value={text}
        onChange={(e) => typed(e.target.value)}
        onBlur={() => {
          if (text && !vnToIso(text)) setText(isoToVn(value));
        }}
        required={required}
        disabled={disabled}
        pattern="\d{2}/\d{2}/\d{4}"
        title="Nhập ngày theo dạng dd/mm/yyyy"
        aria-invalid={invalid || outOfRange || undefined}
      />
      <button
        type="button"
        tabIndex={-1}
        className={cx('absolute right-0 flex h-full w-8 items-center justify-center text-ink-2 hover:text-brand disabled:text-ink-disabled', !bare && 'right-1')}
        onClick={openPicker}
        disabled={disabled}
        aria-label="Mở lịch"
      >
        <CalendarIcon />
      </button>
      <input
        ref={native}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          setText(isoToVn(e.target.value));
          emit(e.target.value);
        }}
      />
    </div>
  );
}

/** Giờ 24h "HH:mm", không phụ thuộc ngôn ngữ trình duyệt (tránh SA/CH, AM/PM). */
function TimeText({ value, onChange, disabled, invalid }: { value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => {
    if (validTime(value) && value !== text) setText(value);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      type="text"
      inputMode="numeric"
      placeholder="hh:mm"
      className="input num w-24"
      value={text}
      disabled={disabled}
      aria-label="Giờ (24h)"
      aria-invalid={invalid || undefined}
      onChange={(e) => {
        const d = e.target.value.replace(/\D/g, '').slice(0, 4);
        const t = d.length <= 2 ? d : `${d.slice(0, 2)}:${d.slice(2)}`;
        setText(t);
        onChange(validTime(t) ? t : '');
      }}
      onBlur={() => {
        if (text && !validTime(text)) setText(value);
      }}
    />
  );
}

const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/**
 * Ngày + giờ (giờ Việt Nam). value/onChange dùng định dạng của input datetime-local: YYYY-MM-DDTHH:mm,
 * để các hàm toLocalInput/fromLocalInput cũ dùng tiếp được.
 */
export function DateTimeInput({ value, onChange, disabled, invalid }: { value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean }) {
  const [day, setDay] = useState(value.slice(0, 10));
  const [hm, setHm] = useState(value.slice(11, 16));
  const emitted = useRef(value);
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setDay(value.slice(0, 10));
      setHm(value.slice(11, 16));
    }
  }, [value]);
  const emit = (d: string, t: string) => {
    const v = d && t ? `${d}T${t}` : '';
    emitted.current = v;
    onChange(v);
  };
  return (
    <div className="flex gap-2">
      <DateInput
        className="flex-1"
        value={day}
        disabled={disabled}
        invalid={invalid}
        onChange={(d) => {
          setDay(d);
          emit(d, hm);
        }}
      />
      <TimeText
        value={hm}
        disabled={disabled}
        invalid={invalid}
        onChange={(t) => {
          setHm(t);
          emit(day, t);
        }}
      />
    </div>
  );
}
