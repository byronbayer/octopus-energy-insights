/**
 * `shade` is a grey scale that follows the light or dark theme: each step is a CSS variable set in
 * src/index.css. In light mode it equals Tailwind's slate, so the dashboard looks as it always has.
 * Use `shade-*` on the dashboard and keep `slate-*` for things that should look the same in both
 * themes, such as the always-dark login and Settings screens.
 */
const SHADE_STEPS = [0, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900];
const shade = Object.fromEntries(SHADE_STEPS.map(step => [step, `rgb(var(--shade-${step}) / <alpha-value>)`]));

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  // The `dark` class on <html> is set from the saved choice or the device's setting (src/ui/theme.tsx).
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'sans-serif'],
      },
      colors: { shade },
    },
  },
  plugins: [],
};
