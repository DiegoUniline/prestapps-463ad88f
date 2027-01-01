import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/hooks/usePlan";
import { useCurrentUserRole } from "@/hooks/useCurrentUserRole";
import { FUNCIONES, funcionDeRuta, PLANES, type Funcion } from "@/lib/planes";
import { puente } from "@/lib/puente";

/** Candado en el menú para lo que su plan no trae. */
export function CandadoPlan({ ruta }: { ruta: string }) {
  const { incluye } = usePlan();
  const f = funcionDeRuta(ruta);
  return f && !incluye(f) ? <Lock className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="No está en tu plan" /> : null;
}

/** Muestra lo que trae la función en lugar de la pantalla cuando el plan no la incluye. */
export function AvisoPlan({ funcion }: { funcion: Funcion }) {
  const { role } = useCurrentUserRole();
  const { titulo, sirve, desde } = FUNCIONES[funcion];
  const plan = PLANES.find((p) => p.nombre === desde)!;
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-10 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Lock className="h-7 w-7" /></span>
      <div className="space-y-2"><h1 className="text-2xl font-bold">{titulo}</h1><p className="text-muted-foreground">{sirve}</p></div>
      {/* En la app del teléfono no se venden planes. */}
      {puente() ? <p className="text-sm">Tu plan no incluye esta función.</p> : role !== "admin" ? <p className="text-sm">El plan de tu empresa no la incluye. Pídesela a tu administrador.</p> : <>
        <div className="w-full rounded-2xl border bg-card p-4 text-left">
          <p className="font-semibold">Viene en el plan {desde}{plan.nombre === "Profesional" && " y en el Total"}</p>
          <ul className="mt-3 space-y-2 text-sm">{plan.trae.map((t) => <li key={t} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{t}</li>)}</ul>
        </div>
        <Button asChild className="h-12 w-full"><Link to="/mi-suscripcion">Ver planes</Link></Button>
      </>}
    </div>
  );
}

export function FuncionDelPlan({ children }: { children: ReactNode }) {
  const { incluye } = usePlan();
  const f = funcionDeRuta(useLocation().pathname);
  return f && !incluye(f) ? <AvisoPlan funcion={f} /> : <>{children}</>;
}
