/**
 * Theo skill airline-booking-design (preset Tailwind v3): thay hẳn bảng màu, bo góc, đổ bóng, cỡ chữ.
 * Không còn rounded-xl, shadow-lg, bg-slate-*… Màu lấy từ biến CSS trong src/tokens.css (data-theme="navy").
 */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      white: '#FFFFFF',
      brand: { DEFAULT: 'var(--brand)', hover: 'var(--brand-hover)', tint: 'var(--brand-tint)', line: 'var(--brand-line)', on: 'var(--on-brand)' },
      ink: { DEFAULT: 'var(--text)', 2: 'var(--text-2)', muted: 'var(--text-muted)', disabled: 'var(--disabled-text)' },
      surface: { DEFAULT: 'var(--surface)', 2: 'var(--surface-2)' },
      line: { DEFAULT: 'var(--line)', strong: 'var(--line-strong)' },
      danger: { DEFAULT: 'var(--danger)', bg: 'var(--danger-bg)' },
      success: { DEFAULT: 'var(--success)', bg: 'var(--success-bg)' },
      warning: { DEFAULT: 'var(--warning)', bg: 'var(--warning-bg)' },
    },
    borderRadius: { none: '0', sm: '2px', DEFAULT: '2px', md: '4px' },
    boxShadow: { none: 'none', pop: 'var(--shadow-pop)' },
    fontFamily: {
      sans: ['Inter', '"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'],
      mono: ['"JetBrains Mono"', 'Consolas', '"Courier New"', 'monospace'],
    },
    fontSize: {
      xs: ['12px', '16px'],
      sm: ['13px', '18px'],
      base: ['14px', '20px'],
      lg: ['16px', '22px'],
      xl: ['20px', '26px'],
      '2xl': ['24px', '30px'],
      '3xl': ['28px', '34px'],
    },
    extend: {
      maxWidth: { container: '1200px' },
      height: { control: '40px', cta: '48px', header: '56px' },
    },
  },
  plugins: [],
};
