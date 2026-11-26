/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        ink: { DEFAULT: '#191919', 2: '#666666', 3: '#8a8a8a' },
        plane: '#f7f7f8',
        hair: '#e4e5e7',
        hair2: '#eeeff1',
        grid: '#e7e7e7',
        axis: '#c2c2c2',
        brand: { 50: '#eef5fe', 100: '#cce3fd', 200: '#9dc8f7', 300: '#6aabf1', 400: '#338ced', 500: '#257de0', 600: '#1b64be', 700: '#0f4a96', 800: '#0e3d7e' },
        good: { DEFAULT: '#0aac23', text: '#006c10', bg: '#e9f7ec' },
        warn: { DEFAULT: '#fbb315', text: '#7a5200', bg: '#fff6de' },
        serious: { DEFAULT: '#f18a59', text: '#a3461c', bg: '#fdeee6' },
        critical: { DEFAULT: '#dc3c3d', text: '#b02526', bg: '#fdeaea' },
      },
      boxShadow: {
        card: '0 1px 2px rgba(11,11,11,0.04)',
        pop: '0 8px 30px rgba(11,11,11,0.14), 0 0 0 1px rgba(11,11,11,0.08)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'slide-in': { from: { transform: 'translateX(16px)', opacity: '0' }, to: { transform: 'translateX(0)', opacity: '1' } },
      },
      animation: { 'fade-in': 'fade-in 160ms ease-out', 'slide-in': 'slide-in 180ms ease-out' },
    },
  },
  plugins: [],
};
