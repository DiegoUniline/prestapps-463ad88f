/**
 * Identidad de la marca: único lugar donde cambiar nombre, colores y archivos.
 * También la leen vite.config.ts (manifest de la PWA) e index.html (%MARCA_…%).
 * Los tonos de Tailwind viven en src/index.css (--primary y --foreground) y el nombre que usan
 * los mensajes del servidor, en la constante APP_NAME de cada Edge Function.
 */
export const MARCA = {
  nombre: "FINAMEC",
  eslogan: "Crédito y cobranza inteligente.",
  descripcion: "Conoce cuánto ganas de verdad. Controla préstamos, cobranza, gastos, cajas y cartera desde un solo lugar.",
  colorPrincipal: "#ED1450",
  /** El mismo color para jsPDF, que pide RGB. */
  colorPrincipalRgb: [237, 20, 80] as [number, number, number],
  grafito: "#161619",
  /** Archivos públicos. Súbele la versión si cambian, para que el navegador no use los anteriores. */
  recursos: {
    favicon: "/marca/favicon.svg?v=1",
    faviconIco: "/favicon.ico?v=finamec-1",
    icono180: "/marca/icon-180.png?v=1",
    icono192: "/marca/icon-192.png?v=1",
    icono512: "/marca/icon-512.png?v=1",
    /** Con margen para el recorte redondo de Android. */
    iconoAdaptable: "/marca/icon-adaptable-512.png?v=1",
    /** Silueta blanca para la barra de avisos. */
    insignia: "/marca/insignia-96.png?v=1",
  },
} as const;
