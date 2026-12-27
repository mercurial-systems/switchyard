import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./theme.css";   // first: it declares the cascade-layer order every other sheet joins
import "./shell.css";    // the shell, Home and the painted-sky finish, over the token sheet
import "../electron/menus.css";
// Offscreen PDF and slide snapshots only need the print route. Never boot the
// company shell or subscribe to its account, automation and session events there.
const App = location.hash.startsWith("#print/")
  ? lazy(() => import("./views/PrintDeck"))
  : lazy(() => import("./App"));

// renderer errors, read by the smoke run (electron/main.cjs)
declare global { interface Window { __switchyardErrors?: string[] } }
window.__switchyardErrors = [];
addEventListener("error", (e) => window.__switchyardErrors!.push(String(e.message)));
addEventListener("unhandledrejection", (e) => window.__switchyardErrors!.push(String(e.reason?.message ?? e.reason)));

createRoot(document.getElementById("root")!).render(<StrictMode><Suspense><App /></Suspense></StrictMode>);
