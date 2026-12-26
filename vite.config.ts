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
      registerType: "autoUpdate",
      includeAssets: ["favicon.ico", "marca/*"],
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        // Supabase REST/RPC/Functions/Auth responses (financial data) are never cached by the SW.
        // Only public storage objects (logos, static assets) are cached.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/daxhtnqvvyfbsvyktdnk\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "supabase-storage-public-cache",
              expiration: { maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
        cleanupOutdatedCaches: true,
        
      },
      manifest: {
        name: MARCA.nombre,
        short_name: MARCA.nombre,
        description: MARCA.eslogan,
        theme_color: MARCA.colorPrincipal,
        background_color: "#F0F0F0",
        display: "standalone",
        orientation: "portrait-primary",
        start_url: "/",
        scope: "/",
        icons: [
          { src: MARCA.recursos.icono192, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: MARCA.recursos.icono512, sizes: "512x512", type: "image/png", purpose: "any" },
          { src: MARCA.recursos.icono512, sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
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
