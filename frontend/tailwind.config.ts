import type { Config } from 'tailwindcss';

// Colours/spacing map to CSS variables from styles/tokens.css (copied from design.md in F1).
export default { content: ['./index.html', './src/**/*.{ts,tsx}'], theme: { extend: {} }, plugins: [] } satisfies Config;
