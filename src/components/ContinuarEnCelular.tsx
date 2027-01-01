import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import qrcode from "qrcode-generator";
import { Check, CheckCircle2, Clock, FileSignature, Image as Foto, Loader2, MessageCircle, QrCode, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useEmpresaConfig } from "@/hooks/useEmpresaConfig";
import { useEnlaces, useExpediente } from "@/hooks/useExpediente";
import { abrirEnlace } from "@/lib/archivos";
import { rpc } from "@/lib/supabaseQuery";
import { enlacesExpediente, FOTOS, SITIO, type TipoFoto } from "@/lib/tramite";
import { cn, errorMessage, fmtDate } from "@/lib/utils";

interface Props { open: boolean; onOpenChange: (v: boolean) => void; clienteId: string; clienteNombre: string; telefono?: string | null; prestamo?: { id: string; folio: string; firmable: boolean } }
interface Creado { id: string; token: string; para: "equipo" | "cliente"; pedidas: typeof FOTOS }
interface Estado { estado: "pendiente" | "abierto" | "terminado" | "cancelado" | "vencido"; firmado: boolean; pdf: string | null; fotos: Partial<Record<TipoFoto, string>> }

function Qr({ texto }: { texto: string }) {
  const { n, d } = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(texto);
    q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let f = 0; f < n; f++) for (let c = 0; c < n; c++) if (q.isDark(f, c)) d += `M${c} ${f}h1v1h-1z`;
    return { n, d };
  }, [texto]);
  return <svg viewBox={`-3 -3 ${n + 6} ${n + 6}`} role="img" aria-label="Código QR para abrir en el celular" className="w-full rounded-2xl bg-white" shapeRendering="crispEdges"><path d={d} fill="#161619" /></svg>;
}

/** Pide las fotos y la firma en el celular: con un código QR o mandándole el enlace al cliente. */
export function ContinuarEnCelular({ open, onOpenChange, clienteId, clienteNombre, telefono, prestamo }: Props) {
  const qc = useQueryClient();
  const { data: config } = useEmpresaConfig();
  const { data: expediente, isLoading } = useExpediente(open ? clienteId : undefined);
  const [fotos, setFotos] = useState<Partial<Record<TipoFoto, boolean>>>({});
  const [firma, setFirma] = useState(true);
  const [creando, setCreando] = useState<"equipo" | "cliente" | null>(null);
  const [creado, setCreado] = useState<Creado | null>(null);
  const firmable = !!prestamo?.firmable;
  const aqui = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const nombre = clienteNombre.split(" ")[0];

  const ofrecidas = FOTOS.filter((f) => config?.tramite_pasos[f.tipo] !== "no");
  const tiene = (t: TipoFoto) => expediente?.find((a) => a.tipo === t);
  // Lo que ya está en el expediente no se vuelve a pedir, salvo que lo marquen.
  const marcada = (t: TipoFoto) => fotos[t] ?? !tiene(t);
  const pedidas = ofrecidas.filter((f) => marcada(f.tipo));
  const conFirma = firmable && firma;

  useEffect(() => { if (open) { setFotos({}); setFirma(true); setCreado(null); } }, [open]);

  const { data: e } = useQuery({
    queryKey: ["tramite", creado?.id],
    enabled: open && !!creado,
    refetchInterval: (q) => (["terminado", "cancelado", "vencido"].includes((q.state.data as Estado | undefined)?.estado ?? "") ? false : 2500),
    queryFn: async () => {
      const { data, error } = await rpc<Estado>("tramite_estado", { p_id: creado!.id });
      if (error) throw error;
      return data;
    },
  });
  const listas = Object.keys(e?.fotos ?? {}).length, terminado = e?.estado === "terminado";
  const { data: enlaces } = useEnlaces(Object.values(e?.fotos ?? {}));
  useEffect(() => { if (terminado) void qc.invalidateQueries({ queryKey: ["expediente", clienteId] }); }, [terminado, clienteId, qc]);

  const crear = async (para: "equipo" | "cliente") => {
    setCreando(para);
    const { data, error } = await rpc<Creado>("tramite_crear", {
      p_cliente: clienteId, p_prestamo: prestamo?.id ?? null, p_firma: conFirma, p_para: para,
      p_pasos: pedidas.map((f) => ({ tipo: f.tipo, obligatorio: config?.tramite_pasos[f.tipo] === "si" })),
    });
    setCreando(null);
    if (error || !data) { toast.error(errorMessage(error) || "No se pudo crear el enlace"); return; }
    setCreado({ ...data, para, pedidas });
  };
  const cerrar = (v: boolean) => {
    // El código de pantalla que nadie abrió deja de servir al cerrar la ventana.
    if (!v && creado?.para === "equipo" && e?.estado === "pendiente") void rpc("tramite_cancelar", { p_id: creado.id });
    if (!v && listas > 0) void qc.invalidateQueries({ queryKey: ["expediente", clienteId] });
    onOpenChange(v);
  };
  const ver = async (ruta: string) => { const u = (await enlacesExpediente([ruta]))[ruta]; if (u) void abrirEnlace(u); };

  const titulo = !creado ? "Continuar en el celular" : terminado ? "Trámite terminado" : creado.para === "cliente" ? `Enlace enviado a ${nombre}` : "Escanea con el celular";
  const sub = !creado ? `Elige qué le vas a pedir a ${nombre}.`
    : terminado ? (e?.pdf ? "El contrato firmado ya está en su expediente. Su copia va por WhatsApp si lo tienes conectado." : "Las fotos ya están en su expediente.")
    : e?.estado === "vencido" ? "El enlace venció." : e?.estado === "cancelado" ? "Este enlace ya no sirve." : e?.estado === "abierto" ? "Ya lo abrió. Aquí verás cada cosa en cuanto llegue."
    : creado.para === "cliente" ? "Puedes cerrar esta ventana: te avisamos cuando termine. El enlace dura 48 horas." : "Con la cámara del celular. El código dura 30 minutos y sirve una sola vez.";

  const fila = (k: string, Icono: typeof Foto, texto: string, hecho: boolean, ruta?: string) => (
    <li key={k} className="flex items-center gap-3 py-2.5">
      <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl", hecho ? "bg-[#DCFCE7] text-[#15803D]" : "bg-muted text-muted-foreground")}>
        {ruta && enlaces?.[ruta] ? <img src={enlaces[ruta]} alt={texto} className="h-full w-full object-cover" /> : hecho ? <Check className="h-5 w-5" /> : <Icono className="h-5 w-5" />}
      </span>
      <span className="min-w-0 flex-1 text-sm font-medium">{texto}</span>
      {hecho ? <CheckCircle2 className="h-5 w-5 shrink-0 text-[#15803D]" /> : <span className="shrink-0 text-xs text-muted-foreground">{terminado ? "Omitida" : "Falta"}</span>}
    </li>
  );

  return (
    <Dialog open={open} onOpenChange={cerrar}>
      <DialogContent className={cn("max-h-[92dvh] overflow-y-auto", creado && creado.para === "equipo" && !terminado ? "sm:max-w-2xl" : "sm:max-w-md")}>
        <DialogHeader>
          <DialogTitle className="text-xl">{titulo}</DialogTitle>
          <DialogDescription>{sub}</DialogDescription>
        </DialogHeader>

        {!creado ? (
          <>
            {isLoading || !config ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div> : (
              <ul className="divide-y divide-border/70 rounded-2xl border px-4">
                {firmable && (
                  <li className="flex items-center gap-3 py-3"><FileSignature className="h-5 w-5 shrink-0 text-primary" />
                    <label htmlFor="tm-firma" className="flex-1 cursor-pointer text-sm font-semibold">{config.pagare_activo ? "Firma de contrato y pagaré" : "Firma de contrato"}<span className="block text-xs font-normal text-muted-foreground">{prestamo!.folio}</span></label>
                    <Switch id="tm-firma" checked={firma} onCheckedChange={setFirma} />
                  </li>
                )}
                {ofrecidas.map((f) => {
                  const ya = tiene(f.tipo);
                  return (
                    <li key={f.tipo} className="flex items-center gap-3 py-3"><Foto className="h-5 w-5 shrink-0 text-muted-foreground" />
                      <label htmlFor={`tm-${f.tipo}`} className="flex-1 cursor-pointer text-sm font-semibold">{f.nombre}<span className="block text-xs font-normal text-muted-foreground">{ya ? `Ya la tienes del ${fmtDate(ya.fecha)}` : config.tramite_pasos[f.tipo] === "si" ? "Obligatoria" : "Opcional"}</span></label>
                      <Switch id={`tm-${f.tipo}`} checked={marcada(f.tipo)} onCheckedChange={(v) => setFotos((x) => ({ ...x, [f.tipo]: v }))} />
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <Button className="h-12 bg-[#D90D45] hover:bg-[#B90A3A]" disabled={!!creando || !config || (!pedidas.length && !conFirma)} onClick={() => crear("equipo")}>{creando === "equipo" ? <Loader2 className="h-4 w-4 animate-spin" /> : aqui ? <><Smartphone className="mr-2 h-4 w-4" />Hacerlo aquí</> : <><QrCode className="mr-2 h-4 w-4" />Mostrar código QR</>}</Button>
              <Button variant="outline" className="h-12 px-2" disabled={!!creando || !config || !telefono || (!pedidas.length && !conFirma)} onClick={() => crear("cliente")}>{creando === "cliente" ? <Loader2 className="h-4 w-4 animate-spin" /> : <><MessageCircle className="mr-2 h-4 w-4" />Mandar por WhatsApp</>}</Button>
            </div>
          </>
        ) : (
          <>
            <div className={cn("grid gap-6", creado.para === "equipo" && !terminado && "sm:grid-cols-[260px_1fr]")}>
              {creado.para === "equipo" && !terminado && (
                <div>
                  {e?.estado === "abierto" ? (
                    <div className="flex aspect-square flex-col items-center justify-center gap-3 rounded-2xl bg-[#161619] text-center text-white"><Smartphone className="h-14 w-14" /><p className="px-6 text-base font-semibold">Conectado. Sigue en el celular</p><Loader2 className="h-5 w-5 animate-spin text-white/70" /></div>
                  ) : e?.estado === "vencido" || e?.estado === "cancelado" ? (
                    <div className="flex aspect-square flex-col items-center justify-center gap-3 rounded-2xl bg-muted"><Clock className="h-12 w-12 text-muted-foreground" /><Button variant="outline" onClick={() => setCreado(null)}>Crear otro código</Button></div>
                  ) : <div className="rounded-2xl border p-2"><Qr texto={`${SITIO}/t/${creado.token}`} /></div>}
                  {aqui && e?.estado !== "abierto" && <Button asChild className="mt-3 h-12 w-full bg-[#D90D45] hover:bg-[#B90A3A]"><Link to={`/t/${creado.token}`}>Seguir en este celular</Link></Button>}
                </div>
              )}
              <ul className="divide-y divide-border/70" aria-live="polite">
                {creado.pedidas.map((f) => fila(f.tipo, Foto, f.nombre, !!e?.fotos[f.tipo], e?.fotos[f.tipo]))}
                {conFirma && fila("firma", FileSignature, "Firma", !!e?.firmado)}
              </ul>
            </div>
            {terminado && e?.pdf && <Button className="h-12 bg-[#D90D45] hover:bg-[#B90A3A]" onClick={() => ver(e.pdf!)}><FileSignature className="mr-2 h-4 w-4" />Ver contrato firmado</Button>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
