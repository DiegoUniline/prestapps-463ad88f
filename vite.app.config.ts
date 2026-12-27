// Compilación para la app del teléfono: `npm run app:web` deja dist-app/, que Capacitor mete en la app.
// Es el mismo código del sitio menos lo que no debe ir en una tienda: venta, registro, suscripción y panel del operador.
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, mergeConfig, type Plugin, type UserConfig } from "vite";
import base from "./vite.config";

const FUERA: Record<string, string> = {
  "src/pages/LandingPage.tsx": "Inicio",
  "src/pages/RegisterPage.tsx": "Entrar",
  "src/pages/MiSuscripcionPage.tsx": "CuentaPausada",
  "src/pages/EmpresasPage.tsx": "Inicio",
  "src/pages/SuperAdminPage.tsx": "Inicio",
  "src/pages/SuperAdminBuroPage.tsx": "Inicio",
  "src/pages/SuperAdminWhatsAppPage.tsx": "Inicio",
  "src/pages/SuperAdminHealthPage.tsx": "Inicio",
};
const SOLO_WEB = ["sw.js", "manifest.webmanifest", "_headers", "robots.txt", "sitemap.xml", "marca/arranque", "marca/capturas"];
const SUPABASE = "https://daxhtnqvvyfbsvyktdnk.supabase.co";
const APP = "'self' capacitor://localhost";
const POLITICA = [
  `default-src ${APP}`,
  `script-src ${APP} 'unsafe-inline' 'wasm-unsafe-eval' blob:`,
  `style-src ${APP} 'unsafe-inline'`,
  `img-src ${APP} data: blob: https:`,
  `font-src ${APP} data:`,
  `media-src ${APP} data: blob: ${SUPABASE}`,
  `connect-src ${APP} data: blob: ${SUPABASE} wss://${new URL(SUPABASE).host}`,
  `worker-src ${APP} blob:`,
  `frame-src ${APP} blob: data:`,
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

/** server.errorPath: la ve un Android con el visor web muy atrasado. */
const ACTUALIZA = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FINAMEC</title>
<body style="margin:0;min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:32px;box-sizing:border-box;font:17px/1.5 sans-serif;color:#161619;background:#F6F7F9">
<h1 style="font-size:24px;margin:0 0 12px">No se pudo abrir</h1><p style="margin:0">Actualiza Chrome y Android System WebView en Play Store, y vuelve a abrir FINAMEC.</p></body></html>`;

function app(): Plugin {
  const salida = path.resolve(__dirname, "dist-app");
  return {
    name: "finamec-app",
    enforce: "pre",
    load(id) {
      const ruta = path.relative(__dirname, id.split("?")[0]).replaceAll(path.sep, "/");
      if (ruta === "src/components/SubscriptionBanner.tsx") return `export const SubscriptionBanner = () => null;`;
      const cual = FUERA[ruta];
      return cual ? `export { ${cual} as default } from "@/nativo/fuera";` : null;
    },
    transformIndexHtml: {
      order: "pre",
      handler: (html) => html
        .replace("/src/main.tsx", "/src/nativo/main.tsx")
        .replace(/^\s*<link rel="(?:apple-touch-startup-image|apple-touch-icon|preconnect)"[^>]*>\n/gm, "")
        .replace(/^\s*<meta (?:name="(?:apple-mobile-web-app|mobile-web-app|twitter)|property="og)[^>]*>\n/gm, "")
        .replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${POLITICA}" />`),
    },
    closeBundle: { sequential: true, order: "post", handler() {
      for (const a of SOLO_WEB) rmSync(path.join(salida, a), { recursive: true, force: true });
      writeFileSync(path.join(salida, "actualiza.html"), ACTUALIZA);
    } },
  };
}

export default defineConfig((env) => {
  const web = (base as (e: typeof env) => UserConfig)(env);
  // Sin service worker: los archivos ya viven en el teléfono.
  const plugins = (web.plugins ?? []).flat().filter((p) => !(p && "name" in p && String(p.name).startsWith("vite-plugin-pwa")));
  return mergeConfig({ ...web, plugins }, {
    plugins: [app()],
    resolve: { alias: { "virtual:pwa-register": path.resolve(__dirname, "src/test/pwa-register.ts") } },
    build: { outDir: "dist-app", target: ["safari16.4", "chrome108"], emptyOutDir: true },
  });
});
