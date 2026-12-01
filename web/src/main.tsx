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
