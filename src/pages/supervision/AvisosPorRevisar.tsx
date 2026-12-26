import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { pedir, textoAviso, type AvisoSupervision } from "@/lib/supervision";
import { $$, errorMessage, fmtDate } from "@/lib/utils";

export function AvisosPorRevisar({ verDia }: { verDia: (persona: { id: string; nombre: string }, dia: string) => void }) {
  const queryClient = useQueryClient();
  const { data = [], error } = useQuery({ queryKey: ["supervision", "avisos"], queryFn: () => pedir<AvisoSupervision[]>("supervision_avisos") });
  const [abierto, setAbierto] = useState("");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [todos, setTodos] = useState(false);
  if (error) return <p className="text-sm text-destructive">No se pudieron cargar los avisos.</p>;
  if (!data.length) return null;

  const revisar = async (a: AvisoSupervision) => {
    setOcupado(true);
    try {
      await pedir("supervision_revisar", { p_clave: a.clave, p_n: a.n, p_nota: nota || null });
      setAbierto(""); setNota("");
      await queryClient.invalidateQueries({ queryKey: ["supervision", "avisos"] });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Por revisar ({data.length})</CardTitle></CardHeader>
      <CardContent>
        <ul className="divide-y divide-border/60">
          {(todos ? data : data.slice(0, 5)).map((a) => {
            const t = textoAviso(a);
            return (
              <li key={a.clave} className="py-3 first:pt-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="text-sm font-semibold">{t.titulo}{a.total ? ` · ${$$(Number(a.total))}` : ""}</p>
                    <p className="text-xs text-muted-foreground">{a.cobrador} · {fmtDate(a.dia)}</p>
                    <p className="mt-0.5 text-[13px]">{a.detalle || t.ayuda}</p>
                  </div>
                  <div className="flex gap-2">
                    {a.tipo === "rechazado"
                      ? a.prestamoId && <Button asChild variant="outline" size="sm"><Link to={`/prestamos/${a.prestamoId}`}>Ver préstamo</Link></Button>
                      : <Button variant="outline" size="sm" onClick={() => verDia({ id: a.cobradorId, nombre: a.cobrador }, a.dia)}>Ver el día</Button>}
                    {abierto !== a.clave && <Button variant="ghost" size="sm" onClick={() => { setAbierto(a.clave); setNota(""); }}>Marcar revisado</Button>}
                  </div>
                </div>
                {abierto === a.clave && (
                  <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void revisar(a); }}>
                    <Input autoFocus value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} aria-label="Nota de la revisión" placeholder="Qué encontraste (opcional)" />
                    <Button type="submit" disabled={ocupado}>Listo</Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
        {data.length > 5 && !todos && <Button variant="ghost" size="sm" className="mt-1" onClick={() => setTodos(true)}>Ver los {data.length}</Button>}
      </CardContent>
    </Card>
  );
}
