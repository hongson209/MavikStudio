import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installDesktopBehaviour } from "./lib/desktop";
import { loadWallpaper } from "./lib/wallpaper";
import "./styles/index.css";

installDesktopBehaviour();
loadWallpaper();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
