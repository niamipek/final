import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { errorMessage } from '../api/client';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

// ------------------------------------------------------------------ Button
// Cao 40px (lg: 48px), bo 2px, chữ 14px đậm 600. Mỗi vùng chỉ một nút primary.

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  block,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; block?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: 'border-transparent bg-brand text-white hover:bg-brand-hover',
    secondary: 'border-brand bg-white text-brand hover:bg-brand-tint',
    danger: 'border-danger bg-white text-danger hover:bg-danger-bg',
    ghost: 'border-transparent px-2 text-brand hover:underline',
  };
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded border font-semibold transition-colors',
        'disabled:cursor-not-allowed disabled:border-surface-2 disabled:bg-surface-2 disabled:text-ink-disabled',
        size === 'sm' ? 'h-8 px-3 text-sm' : size === 'lg' ? 'h-cta px-6 text-lg' : 'h-control px-4 text-base',
        block && 'w-full',
        styles[variant],
        className,
      )}
    >
      {loading ? 'Đang xử lý…' : children}
    </button>
  );
}

// ------------------------------------------------------------------ Form fields

/** Ô nhập có nhãn; `error` hiện chữ đỏ dưới ô (ô con tự viền đỏ nhờ aria-invalid). */
export function Field({ label, children, hint, error, className }: { label: ReactNode; children: ReactNode; hint?: ReactNode; error?: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)} data-invalid={error ? 'true' : undefined}>
      <span className="label">{label}</span>
      {children}
      {error ? (
        <span className="mt-1 block text-xs font-medium text-danger" role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="mt-1 block text-xs text-ink-muted">{hint}</span>
      )}
    </label>
  );
}

export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx('input', p.className)} />;

export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx('input', p.className)} />;

export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx('input font-mono', p.className)} />;

/** Nhóm lựa chọn nối liền (Một chiều / Khứ hồi…). Lựa chọn đang chọn nền brand. */
export function Segmented<T extends string>({ options, value, onChange, name }: { options: [T, ReactNode][]; value: T; onChange: (v: T) => void; name: string }) {
  return (
    <div className="inline-flex rounded border border-line-strong" role="radiogroup">
      {options.map(([v, label], i) => (
        <label
          key={v}
          className={cx(
            'relative flex h-9 cursor-pointer items-center px-4 text-sm font-medium',
            i > 0 && 'border-l border-line-strong',
            value === v ? 'bg-brand text-white' : 'bg-white text-ink hover:bg-surface',
          )}
        >
          <input type="radio" name={name} className="absolute inset-0 opacity-0" checked={value === v} onChange={() => onChange(v)} />
          {label}
        </label>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Display

/** Giữ khóa màu cũ để không phải sửa các bảng trạng thái; màu thực chỉ còn brand, xám và 3 màu trạng thái. */
const tones = {
  green: 'border-success text-success bg-success-bg',
  red: 'border-danger text-danger bg-danger-bg',
  amber: 'border-warning text-warning bg-warning-bg',
  blue: 'border-brand-line text-brand bg-brand-tint',
  purple: 'border-brand-line text-brand bg-white',
  slate: 'border-line-strong text-ink-2 bg-white',
};

export function Badge({ tone = 'slate', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={cx('inline-flex h-5 items-center whitespace-nowrap rounded border px-1.5 text-xs font-medium', tones[tone])}>{children}</span>;
}

/** Badge cho một trạng thái theo bảng nhãn trong lib/format. */
export function StatusBadge<K extends string>({ map, value }: { map: Record<K, [string, keyof typeof tones]>; value: K }) {
  const [label, tone] = map[value] ?? [value, 'slate'];
  return <Badge tone={tone}>{label}</Badge>;
}

/** Khung (panel): góc vuông, viền 1px, tiêu đề trên nền xám nhạt. */
export function Card({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
      )}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  );
}

/** Đang tải: thanh mảnh 3px màu brand đứng yên, kèm chữ. */
export function Spinner({ label = 'Đang tải…' }: { label?: string }) {
  return (
    <div className="py-6" role="status">
      <div className="h-[3px] w-full bg-surface-2">
        <div className="h-full w-1/3 animate-pulse bg-brand" />
      </div>
      <p className="mt-2 text-sm text-ink-muted">{label}</p>
    </div>
  );
}

const alertTone = {
  danger: 'border-danger bg-danger-bg',
  warning: 'border-warning bg-warning-bg',
  success: 'border-success bg-success-bg',
  info: 'border-brand bg-brand-tint',
};

/** Thông báo: viền 1px, viền trái 4px màu trạng thái, nền nhạt, không icon. */
export function Alert({ tone, title, children, action }: { tone: keyof typeof alertTone; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={cx('flex items-start gap-3 border border-l-4 px-3 py-2 text-sm text-ink', alertTone[tone])} role={tone === 'danger' ? 'alert' : undefined}>
      <div className="flex-1">
        {title && <b className="font-semibold">{title} </b>}
        {children}
      </div>
      {action}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <Alert
      tone="danger"
      title="Không thực hiện được."
      action={
        onRetry && (
          <button className="link text-sm font-medium" onClick={onRetry}>
            Thử lại
          </button>
        )
      }
    >
      {errorMessage(error)}
    </Alert>
  );
}

export function Notice({ tone = 'blue', children }: { tone?: 'blue' | 'amber' | 'green'; children: ReactNode }) {
  return <Alert tone={tone === 'amber' ? 'warning' : tone === 'green' ? 'success' : 'info'}>{children}</Alert>;
}

export function Empty({ children = 'Không có dữ liệu.' }: { children?: ReactNode }) {
  return <div className="px-4 py-8 text-sm text-ink-muted">{children}</div>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="border border-line bg-white px-4 py-3">
      <div className="text-sm text-ink-2">{label}</div>
      <div className="num mt-1 text-2xl font-semibold text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-muted">{sub}</div>}
    </div>
  );
}

/** Bảng key–value; numeric thì giá trị căn phải, chữ số thẳng cột. */
export function KV({ items, numeric }: { items: [ReactNode, ReactNode][]; numeric?: boolean }) {
  return (
    <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-ink-2">{k}</dt>
          <dd className={cx('font-medium text-ink', numeric && 'num text-right')}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ------------------------------------------------------------------ Table + pagination

export function Table({ head, children, empty, right = [] }: { head: ReactNode[]; children: ReactNode; empty?: boolean; right?: number[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} className={cx('th', right.includes(i) && 'text-right')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="num">{children}</tbody>
      </table>
      {empty && <Empty />}
    </div>
  );
}

export function Pagination({ meta, onPage }: { meta?: { page: number; limit: number; total: number }; onPage: (p: number) => void }) {
  if (!meta) return null;
  const pages = Math.max(1, Math.ceil(meta.total / meta.limit));
  return (
    <div className="num flex items-center justify-between pt-3 text-sm text-ink-2">
      <span>
        {meta.total.toLocaleString('vi-VN')} kết quả · Trang {meta.page}/{pages}
      </span>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
          Trang trước
        </Button>
        <Button variant="secondary" size="sm" disabled={meta.page >= pages} onClick={() => onPage(meta.page + 1)}>
          Trang sau
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Modal
// Góc vuông, viền 1px, shadow-pop, lớp phủ đặc không làm mờ nền.

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[rgba(16,24,40,.5)] p-4 sm:p-8" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" className={cx('w-full border border-line bg-white shadow-pop', wide ? 'max-w-4xl' : 'max-w-lg')} onMouseDown={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button onClick={onClose} className="h-8 w-8 text-xl leading-none text-ink-2 hover:bg-surface-2" aria-label="Đóng">
            ×
          </button>
        </header>
        <div className="max-h-[75vh] overflow-y-auto p-4">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Toast

interface ToastItem {
  id: number;
  tone: 'success' | 'error';
  text: string;
}
const ToastCtx = createContext<{ success: (t: string) => void; error: (e: unknown) => void }>({ success: () => {}, error: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((tone: ToastItem['tone'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4500);
  }, []);
  const value = { success: (t: string) => push('success', t), error: (e: unknown) => push('error', errorMessage(e)) };
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="fixed bottom-20 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 lg:bottom-4" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cx('border border-l-4 bg-white px-3 py-2 text-sm text-ink shadow-pop', t.tone === 'success' ? 'border-success' : 'border-danger')}>
            <b className={t.tone === 'success' ? 'text-success' : 'text-danger'}>{t.tone === 'success' ? 'Thành công. ' : 'Lỗi. '}</b>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

// ------------------------------------------------------------------ Tabs
// Chữ, vạch dưới 3px màu brand ở tab đang chọn.

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, ReactNode][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="no-scrollbar flex gap-4 overflow-x-auto overflow-y-hidden border-b border-line" role="tablist">
      {tabs.map(([k, label]) => (
        <button
          key={k}
          role="tab"
          aria-selected={value === k}
          onClick={() => onChange(k)}
          className={cx('-mb-px whitespace-nowrap border-b-[3px] px-1 py-2 text-sm', value === k ? 'border-brand font-semibold text-ink' : 'border-transparent text-ink-2 hover:text-ink')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Stepper luồng đặt vé

export const BOOKING_STEPS = ['Chọn chuyến bay', 'Hành khách', 'Dịch vụ', 'Chọn chỗ', 'Thanh toán'] as const;

/** Thanh bước: số + chữ, bước hiện tại đậm có vạch dưới 3px; bước đã xong bấm quay lại được (nếu có onGo). */
export function Stepper({ current, onGo }: { current: number; onGo?: (i: number) => void }) {
  return (
    <nav aria-label="Các bước đặt vé" className="mb-6 border-b border-line">
      <ol className="no-scrollbar flex overflow-x-auto overflow-y-hidden">
        {BOOKING_STEPS.map((s, i) => {
          const done = i < current;
          const cur = i === current;
          const label = (
            <>
              <b className="mr-1">{i + 1}</b>
              <span className={cx(!cur && 'hidden md:inline')}>{s}</span>
            </>
          );
          return (
            <li
              key={s}
              aria-current={cur ? 'step' : undefined}
              className={cx(
                '-mb-px flex-1 whitespace-nowrap border-b-[3px] py-3 pr-4 text-sm',
                cur ? 'border-brand font-semibold text-ink' : done ? 'border-transparent text-ink-2' : 'border-transparent text-ink-muted',
              )}
            >
              {done && onGo ? (
                <button className="hover:underline" onClick={() => onGo(i)}>
                  {label}
                </button>
              ) : (
                label
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Khung "Tóm tắt hành trình": cột phải dính khi cuộn (desktop), thanh dính đáy (mobile). */
export function SummaryAside({ children, total, totalLabel = 'Tổng cộng', action }: { children: ReactNode; total: ReactNode; totalLabel?: string; action?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <aside className="hidden lg:block">
        <div className="sticky top-4 border border-line bg-white">
          <h2 className="border-b border-line bg-surface px-4 py-2.5 text-lg font-semibold">Tóm tắt hành trình</h2>
          <div className="space-y-3 px-4 py-3 text-sm">{children}</div>
          <div className="border-t border-line px-4 py-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">{totalLabel}</span>
              <span className="num text-2xl font-semibold">{total}</span>
            </div>
            <p className="mb-3 text-right text-xs text-ink-muted">Đã gồm thuế, phí và lệ phí</p>
            {action}
          </div>
        </div>
      </aside>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white shadow-pop lg:hidden">
        {open && <div className="max-h-[60vh] space-y-3 overflow-y-auto border-b border-line px-4 py-3 text-sm">{children}</div>}
        <div className="flex items-center gap-3 px-4 py-2">
          <div className="flex-1">
            <div className="text-xs text-ink-muted">{totalLabel}</div>
            <div className="num text-lg font-semibold">{total}</div>
          </div>
          <button className="link text-sm" onClick={() => setOpen(!open)}>
            {open ? 'Ẩn' : 'Chi tiết'}
          </button>
          {action}
        </div>
      </div>
      <div className="h-16 lg:hidden" />
    </>
  );
}

/** Một dòng key – số tiền trong khung tóm tắt. */
export function SumRow({ k, v, strong }: { k: ReactNode; v: ReactNode; strong?: boolean }) {
  return (
    <div className={cx('flex justify-between gap-3', strong && 'font-semibold')}>
      <span className="text-ink-2">{k}</span>
      <span className="num text-right">{v}</span>
    </div>
  );
}
