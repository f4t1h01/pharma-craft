// Dev-only UI kit (never shipped in dist/assets/studio.js). Run: npm run ui-kit
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const path = (value) => fileURLToPath(new URL(value, import.meta.url));
export default defineConfig({
	root: path("./ui-kit"),
	plugins: [react(), tailwind()],
	resolve: { alias: { "@": path("./src") } },
	server: { port: 5190, strictPort: true },
	build: { outDir: path("../../dist/ui-kit"), emptyOutDir: true },
});
