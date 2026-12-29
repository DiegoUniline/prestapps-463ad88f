import { useEffect } from "react";
import type { EmpresaCli } from "@/lib/appCliente";
import { usePwa } from "@/lib/pwa";

/** Icono con la inicial de la empresa, dibujado en el teléfono. */
function icono(letra: string, color: string, lado: number): string {
  const c = document.createElement("canvas");
  c.width = c.height = lado;
  const x = c.getContext("2d");
  if (!x) return "";
  x.fillStyle = color;
  x.fillRect(0, 0, lado, lado);
  x.fillStyle = "#fff";
  x.font = `700 ${lado * 0.52}px Inter, system-ui, sans-serif`;
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText(letra, lado / 2, lado * 0.54);
  return c.toDataURL("image/png");
}

/** Mientras está abierta la app del cliente, el nombre, el color y el icono son los de su empresa. */
export function useMarcaEmpresa(e: EmpresaCli | null | undefined) {
  useEffect(() => {
    if (!e) return;
    const letra = e.nombre.trim().charAt(0).toUpperCase() || "·", base = `${location.origin}/c/${e.slug}`;
    const iconos = [192, 512].map((l) => ({ src: icono(letra, e.color, l), sizes: `${l}x${l}`, type: "image/png", purpose: "any" }));
    const manifiesto = URL.createObjectURL(new Blob([JSON.stringify({
      id: base, name: e.nombre, short_name: e.nombre.slice(0, 20), lang: "es-MX", start_url: base, scope: base, display: "standalone", theme_color: "#161619", background_color: "#161619", icons: iconos,
    })], { type: "application/manifest+json" }));
    const titulo = document.title;
    document.title = e.nombre;
    const antes: [Element, string, string | null][] = [];
    const poner = (sel: string, attr: string, v: string) => {
      const el = document.head.querySelector(sel);
      if (el) { antes.push([el, attr, el.getAttribute(attr)]); el.setAttribute(attr, v); }
    };
    // La invitación a instalar que ya estuviera guardada era la de FINAMEC.
    usePwa.setState({ evento: null });
    poner('link[rel="manifest"]', "href", manifiesto);
    poner('link[rel="apple-touch-icon"]', "href", icono(letra, e.color, 180));
    poner('meta[name="apple-mobile-web-app-title"]', "content", e.nombre);
    poner('meta[name="theme-color"]', "content", "#161619");
    return () => {
      document.title = titulo;
      for (const [el, a, v] of antes) if (v != null) el.setAttribute(a, v);
      URL.revokeObjectURL(manifiesto);
    };
  }, [e]);
}
