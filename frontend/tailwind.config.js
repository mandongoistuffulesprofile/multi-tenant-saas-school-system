/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Institutional palette. The legacy `kenyan` names are retained so
        // existing surfaces keep working, but they now resolve to the formal
        // brand tokens rather than the national flag colours.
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
        // Bright variant for green-on-navy surfaces (events log, live indicators).
        // #2E6B57 is only 3.1:1 on brand-900; this is 9.4:1 and still the same hue.
        "status-live": "#4FD1A5",
        // Was #A66A1F, which measured 4.47:1 on white and 4.27:1 on the app
        // background: a fail at body size both as text and as a white-on-fill.
        // #8F5A17 is 5.76:1 and 5.51:1, same hue.
        warning: "#8F5A17",
        danger: "#A33A3A",
        // Secondary copy. `text-muted` was used 32 times and defined nowhere, so
        // it rendered as full-strength body text. slate-500 measures 4.76:1.
        muted: "#64748B",
        // NOTE: the `kenyan` aliases were removed. Every `kenyan-red` call site
        // meant "red" but rendered the brand navy; they now name brand-800
        // explicitly. Do not reintroduce colour aliases named after a hue.
      },
      fontFamily: {
        // Self-hosted variable Inter, bundled by @fontsource-variable/inter.
        // The Google Fonts <link> is gone: it was a third-party render-blocking
        // request on the critical path of a phone-first app.
        sans: ['"Inter Variable"', "Inter", "system-ui", "sans-serif"],
        // One family everywhere. `display` used to declare Poppins, which was
        // never loaded, so every `font-display` heading silently fell back to
        // system-ui and differed from the body.
        display: ['"Inter Variable"', "Inter", "system-ui", "sans-serif"],
      },
      borderRadius: {
        xl: "0.875rem",
        "2xl": "1.125rem",
      },
      boxShadow: {
        card: "0 1px 2px rgba(15, 31, 46, 0.04), 0 1px 3px rgba(15, 31, 46, 0.06)",
      },
    },
  },
  plugins: [],
}
