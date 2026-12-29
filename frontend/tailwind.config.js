/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#F4F6F9",
          100: "#E7ECF2",
          600: "#274764",
          700: "#1D3550",
          800: "#16283A",
          900: "#0F1F2E",
        },
        accent: {
          50: "#F7F2EC",
          400: "#B9946D",
          500: "#A67C52",
          700: "#7A5A3A",
        },
        success: "#2E6B57",
        // High-contrast emerald variant for dark brand-900 surfaces (9.4:1 contrast).
        "status-live": "#4FD1A5",
        // Was #A66A1F, which measured 4.47:1 on white: a fail at body size
        // both as text and as white-on-fill. #8F5A17 is 5.76:1, same hue.
        warning: "#8F5A17",
        // Darker warning shade used for status text on warning-50.
        "warning-700": "#8A5516",
        "warning-50": "#FBF3E6",
        "success-50": "#EAF0EE",
        danger: "#B91C1C",
        "danger-50": "#F6EBEB",
        // Design-system tokens for muted text on all light surfaces and for
        // field outlines that meet the 3:1 non-text contrast minimum.
        "muted-text": "#5B6778",
        "field-border": "#8792A5",
        ink: "#0F1F2E",
        navy: "#16283A",
        // Legacy keys retained for backwards compatibility during incremental cleanup
      },
      // System font stacks: no external font request, readable on low-end
      // Android and iOS, and the app shell renders fully offline.
      fontFamily: {
        sans: ["system-ui", "-apple-system", "'Segoe UI'", "Roboto", "'Noto Sans'", "'Helvetica Neue'", "Arial", "sans-serif"],
        display: ["system-ui", "-apple-system", "'Segoe UI'", "Roboto", "'Noto Sans'", "'Helvetica Neue'", "Arial", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      borderRadius: {
        lg: "0.5rem",
        xl: "0.75rem",
        "2xl": "1rem",
      },
      boxShadow: {
        card: "0 1px 2px rgba(15, 23, 42, 0.04)",
        xs: "0 1px 2px rgba(15, 23, 42, 0.05)",
      },
    },
  },
  plugins: [],
};
