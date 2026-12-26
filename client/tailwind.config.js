/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          DEFAULT: '#0F2942',
          dark: '#0A1C2E',
          light: '#163A5C',
        },
        academic: {
          DEFAULT: '#1E3A5F',
          hover: '#264977',
          soft: '#EAF0F6',
        },
        canvas: '#F4F6F9',
        surface: '#FFFFFF',
        borderSubtle: '#D8E0E8',
        emeraldOk: '#047857',
        amberWarn: '#B45309',
        crimsonErr: '#B91C1C',
      },
      fontFamily: {
        sans: [
          'Segoe UI',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
        mono: [
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'Liberation Mono',
          'Courier New',
          'monospace',
        ],
      },
      boxShadow: {
        card: '0 1px 3px rgba(15, 41, 66, 0.06), 0 1px 2px rgba(15, 41, 66, 0.04)',
        elevated: '0 10px 25px rgba(15, 41, 66, 0.12), 0 4px 10px rgba(15, 41, 66, 0.06)',
      },
    },
  },
  plugins: [],
};
