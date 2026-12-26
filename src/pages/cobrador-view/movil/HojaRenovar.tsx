import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { refrescarRutaPrestamo, type Parada } from "@/lib/ruta";
import { rpc } from "@/lib/supabaseQuery";
import { $$, errorMessage } from "@/lib/utils";
import { Ficha, Hoja } from "./piezas";

/** El cobrador propone la renovación frente al cliente; la oficina la aprueba en Solicitudes. */
export function HojaRenovar({ parada: p, cerrar }: { parada: Parada; cerrar: () => void }) {
  const queryClient = useQueryClient();
  const tope = p.renueva ?? 0;
  const [texto, setTexto] = useState(String(tope));
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);
  const monto = Number(texto) || 0;
  const opciones = [...new Set([0.5, 0.75, 1].map((x) => Math.round((tope * x) / 100) * 100))].filter((n) => n > 0);

  const enviar = async () => {
    setGuardando(true);
    try {
      const { error } = await rpc("renovacion_solicitar", { p_prestamo: p.id, p_monto: monto, p_notas: nota || null });
      if (error) throw error;
      toast.success("Solicitud enviada. La oficina la revisa y le avisa al cliente");
      refrescarRutaPrestamo(queryClient, p.id);
      void queryClient.invalidateQueries({ queryKey: ["solicitudes"] });
      cerrar();
    } catch (err) {
      toast.error(errorMessage(err) || "No se pudo enviar la solicitud");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Hoja abierta cerrar={cerrar} titulo={`Renovar a ${p.cliente}`} detalle={`${p.folio ?? "Su crédito"} · aún debe ${$$(p.saldo)}`}>
      <label className="flex items-center gap-3 rounded-2xl bg-muted/60 px-4 text-sm font-semibold">Monto
        <span className="ml-auto text-3xl font-bold">$</span>
        <Input type="number" inputMode="decimal" min="0" max={tope} step="100" value={texto} onFocus={(e) => e.target.select()} onChange={(e) => setTexto(e.target.value)}
          className="kpi-num h-16 w-40 border-0 bg-transparent px-0 text-left text-3xl font-bold tabular-nums shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 md:text-3xl" />
      </label>
      <p className={`mt-1 min-h-5 px-1 text-xs ${monto > tope ? "text-destructive" : "text-muted-foreground"}`}>{monto > tope ? `Lo máximo que puedes proponer es ${$$(tope)}` : `Hasta ${$$(tope)} con el mismo plazo y tasa de su crédito actual. Si quiere más, escríbelo en la nota.`}</p>
      {opciones.length > 1 && <div className="mt-2 flex gap-2">{opciones.map((n) => <Ficha key={n} className="flex-1" activa={monto === n} onClick={() => setTexto(String(n))}>{$$(n)}</Ficha>)}</div>}
      <Textarea aria-label="Nota" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota para la oficina (opcional)" rows={2} maxLength={500} className="mt-3 text-base" />
      <button type="button" disabled={guardando || monto <= 0 || monto > tope} onClick={enviar}
        className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-50">
        {guardando && <Loader2 className="h-5 w-5 animate-spin" />}Enviar a la oficina
      </button>
      <p className="mt-2 text-center text-xs text-muted-foreground">No prometas el dinero: todavía falta que lo aprueben.</p>
    </Hoja>
  );
}
