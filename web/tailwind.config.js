/** Tokens from the 2026-12-01 redesign (index.css): ink actions, highlight only for quotes, light / dim / dark. */
const c = (k) => `hsl(var(--${k}) / <alpha-value>)`;
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Wanted Sans Variable"', '"Wanted Sans"', '"Noto Sans KR"', "system-ui", "sans-serif"],
        read: ['"RIDIBatang"', '"Noto Serif KR"', "serif"], // quoted passages and originals
        mono: ['"IBM Plex Mono"', "ui-monospace", "monospace"],
      },
      // five steps: 40 page title (32 on phones) / 20 section / 16 body / 14 UI / 12 secondary
      fontSize: {
        xs: ["12px", "16px"], sm: ["14px", "20px"], base: ["16px", "24px"], lg: ["20px", "28px"], xl: ["20px", "28px"],
        "2xl": ["20px", "28px"], "3xl": ["32px", "40px"], "4xl": ["40px", "48px"],
      },
      // two radii: 4px for controls and rows, 8px for cards and dialogs
      borderRadius: { sm: "4px", DEFAULT: "4px", md: "4px", lg: "8px", xl: "8px", "2xl": "8px" },
      colors: {
        background: c("background"), foreground: c("foreground"), card: c("card"), page: c("page"),
        accent: c("accent"), border: c("border"), hl: c("hl"), ok: c("ok"), bad: c("bad"), warn: c("warn"), faint: c("faint"),
        muted: { DEFAULT: c("muted"), foreground: c("muted-foreground") },
        primary: { DEFAULT: c("primary"), foreground: c("primary-foreground") },
      },
    },
  },
};
