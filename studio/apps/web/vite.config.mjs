import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const path = (value) => fileURLToPath(new URL(value, import.meta.url));
export default defineConfig({
	plugins: [react()],
	resolve: { alias: { "@": path("./src") } },
	define: { "process.env.NODE_ENV": '"production"' },
	build: {
		outDir: path("../../dist/assets"),
		emptyOutDir: false,
		lib: {
			entry: path("./src/main.jsx"),
			name: "PharmaCraftStudio",
			formats: ["iife"],
			fileName: () => "studio.js",
		},
	},
});
