import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  resolve: {
    alias: {
      "@core": path.resolve(repoRoot, "core"),
      "@samples": path.resolve(repoRoot, "samples"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/bridge-proxy": {
        target: "http://127.0.0.1:47832",
        changeOrigin: true,
        rewrite: (reqPath) => reqPath.replace(/^\/bridge-proxy/, "") || "/",
      },
    },
    fs: {
      allow: [repoRoot],
    },
  },
  build: {
    outDir: path.resolve(__dirname, "dist"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom", "lucide-react"],
          "three-vendor": ["three"],
        },
      },
    },
  },
});
