/** Same shadcn-style tokens as the approved prototype (design/refind-app_2026-11-19.html). */
const c = (k) => `hsl(var(--${k}) / <alpha-value>)`;
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", '"Noto Sans KR"', "system-ui", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "monospace"],
      },
      colors: {
        background: c("background"), foreground: c("foreground"), card: c("card"), page: c("page"),
        accent: c("accent"), border: c("border"), hl: c("hl"), ok: c("ok"), bad: c("bad"),
        muted: { DEFAULT: c("muted"), foreground: c("muted-foreground") },
        primary: { DEFAULT: c("primary"), foreground: c("primary-foreground") },
      },
    },
  },
};
