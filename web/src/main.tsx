import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import "./index.css";
import { applyTheme, readTheme } from "./components/ui.tsx";

applyTheme(readTheme());

// After an update the old page asks for code files that no longer exist (they are renamed on every build).
// Reload once to get the new version instead of leaving a blank screen; never loop.
addEventListener("vite:preloadError", (e) => {
  const KEY = "refind-reloaded-for-update";
  let last = 0;
  try { last = Number(sessionStorage.getItem(KEY) || 0); } catch { /* storage blocked: reload anyway, once per load */ }
  if (Date.now() - last < 60_000) return; // already reloaded a moment ago: let the error show
  e.preventDefault();
  try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* ignore */ }
  location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// On a phone the bottom bar and the AI button sit right above the on-screen keyboard and cover the text being
// written: while a text field has focus AND the keyboard is up (the visible area shrank) they step aside.
const typing = () => {
  const el = document.activeElement as HTMLElement | null;
  const field = !!el && (el.isContentEditable || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|file|range|color)$/.test((el as HTMLInputElement).type)));
  const keyboard = !!window.visualViewport && window.visualViewport.height < window.innerHeight * 0.75;
  if (field && keyboard) document.documentElement.dataset.typing = ""; else delete document.documentElement.dataset.typing;
};
addEventListener("focusin", typing);
addEventListener("focusout", () => setTimeout(typing, 0));
window.visualViewport?.addEventListener("resize", typing);
