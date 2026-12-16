import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  server: { port: 5178, strictPort: false },
  clearScreen: false,
  build: {
    // WebView2 trên Windows 10/11 luôn mới hơn mốc này — bỏ polyfill không cần.
    target: "chrome110",
    // Vite 8 dùng Rolldown/Oxc — không đặt "esbuild" (gói đó không còn cần).
    minify: true,
    cssMinify: true,
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // Tách vendor: đổi code ứng dụng không làm hỏng cache React/Radix,
        // và WebView chỉ phải nạp lại phần đã đổi.
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
            return "react";
          }
          if (id.includes("@tauri-apps")) return "tauri";
          if (/[\\/]node_modules[\\/](radix-ui|lucide-react)[\\/]/.test(id)) {
            return "ui";
          }
          return "vendor";
        },
      },
    },
  },
});
