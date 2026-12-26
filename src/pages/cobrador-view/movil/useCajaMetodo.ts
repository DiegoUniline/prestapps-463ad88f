import { useState } from "react";
import { useMetodosPagoActivos } from "@/hooks/useCatalogos";

const CAJA = "cobro:caja";
const SIN_CATALOGO = [{ id: "efectivo", nombre: "Efectivo" }];
const guardada = () => { try { return localStorage.getItem(CAJA) || ""; } catch { return ""; } };

/** Método de pago y caja de un cobro; recuerda la última caja usada en el equipo. */
export function useCajaMetodo(cajas: { id: string; nombre: string }[]) {
  const { data: catalogo } = useMetodosPagoActivos();
  const metodos = catalogo?.length ? catalogo : SIN_CATALOGO;
  const [elegido, setMetodo] = useState("");
  const [cajaElegida, setCaja] = useState(guardada);
  const caja = cajas.some((c) => c.id === cajaElegida) ? cajaElegida : cajas[0]?.id || "";
  return {
    metodos, metodo: elegido || (metodos.find((m) => m.nombre === "Efectivo") ?? metodos[0]).nombre, setMetodo, caja, setCaja,
    recordar: () => { try { localStorage.setItem(CAJA, caja); } catch { /* sin almacenamiento */ } },
  };
}
