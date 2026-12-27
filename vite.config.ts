import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { VitePWA } from "vite-plugin-pwa";
import { MARCA } from "./src/config/marca";

const marcaHtml: Record<string, string> = {
  NOMBRE: MARCA.nombre,
  ESLOGAN: MARCA.eslogan.replace(/\.$/, ""),
  DESCRIPCION: MARCA.descripcion,
  COLOR: MARCA.colorPrincipal,
  FAVICON: MARCA.recursos.favicon,
  FAVICON_ICO: MARCA.recursos.faviconIco,
  ICONO_180: MARCA.recursos.icono180,
  ICONO_512: MARCA.recursos.icono512,
};

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    react(),
    {
      name: "marca-html",
      transformIndexHtml: { order: "pre" as const, handler: (html: string) => html.replace(/%MARCA_(\w+?)%/g, (_, k: string) => marcaHtml[k]) },
    },
    VitePWA({
      // src/sw.ts: archivos guardados, avisos y versiones. La app decide cuándo activar la nueva.
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt",
      includeAssets: ["favicon.ico"],
      includeManifestIcons: false,
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,woff2}", "favicon.ico", "marca/*.{svg,png}"],
        dontCacheBustURLsMatching: /^assets\//,
      },
      manifest: {
        id: "/",
        name: MARCA.nombre,
        short_name: MARCA.nombre,
        description: MARCA.descripcion,
        lang: "es-MX",
        dir: "ltr",
        categories: ["finance", "business"],
        theme_color: MARCA.colorPrincipal,
        background_color: "#F6F7F9",
        display: "standalone",
        orientation: "any",
        // /dashboard lleva a cada quien a su pantalla según su rol; "/" es la página de venta.
        start_url: "/dashboard",
        scope: "/",
        icons: [
          { src: MARCA.recursos.icono192, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: MARCA.recursos.icono512, sizes: "512x512", type: "image/png", purpose: "any" },
          { src: MARCA.recursos.iconoAdaptable, sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: MARCA.recursos.insignia, sizes: "96x96", type: "image/png", purpose: "monochrome" },
        ],
        shortcuts: [
          { name: "Mi cobranza", url: "/mi-cobranza", icons: [{ src: MARCA.recursos.icono192, sizes: "192x192" }] },
          { name: "Buscar cliente", url: "/mi-cobranza?view=buscar", icons: [{ src: MARCA.recursos.icono192, sizes: "192x192" }] },
          { name: "Nuevo préstamo", url: "/prestamos/nuevo", icons: [{ src: MARCA.recursos.icono192, sizes: "192x192" }] },
        ],
        screenshots: [
          { src: "/marca/capturas/ruta.webp", sizes: "824x1678", type: "image/webp", form_factor: "narrow", label: "Tu ruta del día" },
          { src: "/marca/capturas/cobro.webp", sizes: "824x1678", type: "image/webp", form_factor: "narrow", label: "Cobro a varios créditos" },
          { src: "/marca/capturas/riesgo.webp", sizes: "1280x800", type: "image/webp", form_factor: "wide", label: "Riesgo de la cartera" },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@wasm-audio-decoders/opus-ml": path.resolve(__dirname, "./src/lib/voz/sinRealce.ts"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Function form so recharts stays out of the entry: Rollup moves unassigned shared deps
        // (e.g. clsx) into a manual chunk, which made the entry import vendor-charts.
        manualChunks(id) {
          // Shared helpers used by the entry; keep them out of vendor-charts.
          if (id.includes("commonjsHelpers") || /node_modules\/(clsx|tailwind-merge)\//.test(id)) return "vendor-react";
          if (!id.includes("node_modules")) return;
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run\/router)\//.test(id)) return "vendor-react";
          if (id.includes("node_modules/@tanstack/")) return "vendor-query";
          if (id.includes("node_modules/@supabase/")) return "vendor-supabase";
          if (/node_modules\/@radix-ui\/react-(dialog|popover|select|tabs)\//.test(id)) return "vendor-ui";
          if (/node_modules\/(recharts|recharts-scale|react-smooth|victory-vendor|d3-[^/]+|internmap)\//.test(id)) return "vendor-charts";
        },
      },
    },
  },
}));
