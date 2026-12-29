import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { llamarFuncion } from "@/lib/funciones";

interface Estado { estado: "esperando" | "activo" | "vencido"; qr?: string | null; codigo?: string | null }

/** Vincula un celular: con el QR, o con un código cuando el WhatsApp está en este mismo celular. */
export function ConectarQr({ numeroId, telefono, cerrar }: { numeroId?: string; telefono?: string | null; cerrar: (conectado: boolean) => void }) {
  const [modo, setModo] = useState<"qr" | "codigo">("qr");
  const [tel, setTel] = useState(telefono?.replace(/^52(?=\d{10}$)/, "") ?? "");
  const [pedido, setPedido] = useState<{ telefono?: string; vez: number } | null>({ vez: 0 });
  const [e, setE] = useState<Estado | null>(null);
  const [error, setError] = useState("");
  const listo = e?.estado === "activo";
  const alCerrar = useRef(cerrar);
  alCerrar.current = cerrar;
  // El segundo intento sigue con el mismo número, no crea otro.
  const id = useRef(numeroId);

  useEffect(() => {
    if (!pedido) return;
    let vivo = true, reloj = 0, fallos = 0;
    setE(null); setError("");
    const falla = (x: unknown) => { if (vivo) setError(x instanceof Error ? x.message : "No se pudo conectar"); };
    const revisar = async () => {
      try {
        const r = await llamarFuncion<Estado>("evolution-conexion", { action: "estado", numero_id: id.current });
        if (!vivo) return;
        fallos = 0;
        setE(r);
        if (r.estado === "activo") { reloj = window.setTimeout(() => alCerrar.current(true), 1800); return; }
        if (r.estado === "vencido") { falla(new Error("El código venció. Genera otro.")); return; }
      } catch (x) {
        if (++fallos >= 3) { falla(x); return; }
      }
      if (vivo) reloj = window.setTimeout(() => void revisar(), 3000);
    };
    llamarFuncion<{ numero_id: string }>("evolution-conexion", { action: "crear", numero_id: id.current, telefono: pedido.telefono })
      .then((r) => { id.current = r.numero_id; if (vivo) void revisar(); }).catch(falla);
    return () => { vivo = false; window.clearTimeout(reloj); };
  }, [pedido]);

  const cambiar = (m: "qr" | "codigo") => { setModo(m); setE(null); setError(""); setPedido((p) => (m === "qr" ? { vez: (p?.vez ?? 0) + 1 } : null)); };
  const codigo = e?.codigo?.replace(/^(.{4})(.{4})$/, "$1-$2");
  const otro = () => setPedido((p) => ({ ...p, vez: (p?.vez ?? 0) + 1 }));

  return (
    <Dialog open onOpenChange={(v) => !v && cerrar(listo)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{listo ? "WhatsApp conectado" : "Conectar por QR"}</DialogTitle>
          <DialogDescription>{listo ? "Ya puedes mandar y recibir mensajes." : "En el celular abre WhatsApp → Ajustes → Dispositivos vinculados → Vincular un dispositivo."}</DialogDescription>
        </DialogHeader>
        {listo ? <div className="flex justify-center py-8"><CheckCircle2 className="h-20 w-20 text-green-600" /></div> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-200 p-1" role="tablist">
              {([["qr", "Escanear QR"], ["codigo", "Con código"]] as const).map(([k, t]) => (
                <button key={k} type="button" role="tab" aria-selected={modo === k} onClick={() => modo !== k && cambiar(k)} className={`rounded-md px-3 py-2 text-sm font-medium ${modo === k ? "bg-primary text-primary-foreground" : "text-zinc-700"}`}>{t}</button>
              ))}
            </div>
            {error ? <div className="space-y-3 py-6 text-center"><p className="text-sm text-destructive">{error}</p><Button onClick={otro}>Intentar de nuevo</Button></div>
              : modo === "qr" ? (
                <div className="mx-auto flex aspect-square w-full max-w-[280px] items-center justify-center rounded-xl border bg-white p-2">
                  {e?.qr ? <img src={e.qr} alt="Código QR para vincular WhatsApp" className="h-full w-full" /> : <Loader2 className="h-8 w-8 animate-spin text-zinc-400" />}
                </div>
              ) : pedido ? (
                <div className="space-y-3 py-4 text-center">
                  {codigo ? <p className="font-mono text-3xl font-bold tracking-widest" aria-label="Código para vincular">{codigo}</p> : <Loader2 className="mx-auto h-8 w-8 animate-spin text-zinc-400" />}
                  <p className="text-sm text-muted-foreground">En WhatsApp elige «Vincular con el número de teléfono» y escribe este código. Cambia cada minuto.</p>
                </div>
              ) : (
                <form className="space-y-3" onSubmit={(x) => { x.preventDefault(); setPedido({ telefono: tel, vez: 1 }); }}>
                  <Label htmlFor="qr-tel">Número de WhatsApp</Label>
                  <Input id="qr-tel" type="tel" inputMode="tel" autoComplete="tel" required minLength={10} value={tel} onChange={(x) => setTel(x.target.value)} placeholder="10 dígitos" />
                  <Button type="submit" className="w-full"><Smartphone className="mr-2 h-4 w-4" />Pedir código</Button>
                </form>
              )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
