import { Badge } from "@/components/ui/badge";

export type Pedir = <T = unknown>(accion: string, metodo?: "GET" | "POST", cuerpo?: Record<string, unknown>) => Promise<T>;

/** En qué va la revisión de Meta. */
export function Estado({ e }: { e: string | null }) {
  if (e === "APPROVED") return <Badge className="bg-green-700 text-white hover:bg-green-700">Aprobado</Badge>;
  if (e === "REJECTED") return <Badge variant="destructive">Rechazado por Meta</Badge>;
  if (e === "ERROR" || e === "PAUSED" || e === "DISABLED") return <Badge variant="destructive">{e === "ERROR" ? "No se pudo pedir" : "Detenido por Meta"}</Badge>;
  return <Badge variant="secondary">{e ? "En revisión" : "Sin pedir"}</Badge>;
}
