import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Send, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { supabase } from "@/integrations/supabase/client";
import { fotoPromo } from "@/lib/avisosCliente";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { comprimirImagen } from "@/lib/imagen";
import { rpc } from "@/lib/supabaseQuery";
import { cn, fmtDate } from "@/lib/utils";
import type { Hacer } from "../AppClientesPage";

type Cuantos = [personas: number, conAviso: number];
type Publico = "todos" | "corriente" | "atrasados" | "terminaron" | "ruta";
type BotonP = "prestamo" | "oficina" | "ninguno";
interface PromoFila { id: string; titulo: string; mensaje: string; foto: string | null; publico: Publico; ruta: string | null; vence: string | null; retirada: boolean; fecha: string; personas: number; avisados: number; abrieron: number; tocaron: number; pidieron: number }
interface Datos { publico: Record<Exclude<Publico, "ruta">, Cuantos>; rutas: { id: string; nombre: string; cuantos: Cuantos }[]; promos: PromoFila[] }

const GRUPOS: [Exclude<Publico, "ruta">, string][] = [["todos", "Todos"], ["corriente", "Van al corriente"], ["terminaron", "Ya terminaron de pagar"], ["atrasados", "Tienen atraso"]];
const BOTONES: [BotonP, string][] = [["prestamo", "Pedir préstamo"], ["oficina", "Escribir a la oficina"], ["ninguno", "Sin botón"]];
const VACIA = { titulo: "", mensaje: "", boton: "prestamo" as BotonP, vence: "" };

const Opcion = ({ activa, onClick, children }: { activa: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" role="radio" aria-checked={activa} onClick={onClick} className={cn("min-h-11 rounded-lg px-3.5 text-sm font-semibold", activa ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200")}>{children}</button>
);
const personas = (n: number) => `${n} ${n === 1 ? "persona" : "personas"}`;

export function Promociones({ color, activa, ocupado, hacer }: { color: string; activa: boolean; ocupado: boolean; hacer: Hacer }) {
  const { empresaId, empresaNombre } = useEmpresa();
  const qc = useQueryClient();
  const llave = ["app-clientes-promos", empresaId];
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: llave, enabled: !!empresaId, queryFn: async () => { const { data, error } = await rpc<Datos>("app_cliente_promos"); if (error) throw error; return data!; } });
  const [f, setF] = useState(VACIA);
  const [publico, setPublico] = useState<Publico>("todos");
  const [ruta, setRuta] = useState("");
  const [foto, setFoto] = useState<Blob | null>(null);
  const [confirma, setConfirma] = useState(false);
  const [quitar, setQuitar] = useState<PromoFila | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const vista = useMemo(() => (foto ? URL.createObjectURL(foto) : null), [foto]);
  useEffect(() => () => { if (vista) URL.revokeObjectURL(vista); }, [vista]);
  const pon = <K extends keyof typeof VACIA>(k: K, v: (typeof VACIA)[K]) => setF((x) => ({ ...x, [k]: v }));

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (isError || !data) return <p className="py-10 text-center text-sm">No se pudo cargar. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>;
  const [n, conAviso]: Cuantos = (publico === "ruta" ? data.rutas.find((r) => r.id === ruta)?.cuantos : data.publico[publico]) ?? [0, 0];
  const falta = !activa ? "Primero enciende la app en Configurar" : f.titulo.trim().length < 3 || f.mensaje.trim().length < 3 ? "Escribe el título y el mensaje" : !n ? "Nadie de ese grupo usa la app todavía" : null;

  const elegirFoto = async (archivo?: File) => {
    if (!archivo) return;
    try { setFoto(await comprimirImagen(archivo, 1200, 0.7)); } catch { toast.error("No se pudo leer la foto"); }
  };
  const enviar = async () => {
    setSubiendo(true);
    try {
      let ruta_foto = "";
      if (foto) {
        ruta_foto = `${empresaId}/${crypto.randomUUID()}.webp`;
        const { error } = await supabase.storage.from("promos").upload(ruta_foto, foto, { contentType: "image/webp" });
        if (error) return void toast.error("No se pudo subir la foto. Intenta de nuevo.");
      }
      if (await hacer("app_cliente_promo_enviar", { p: { ...f, foto: ruta_foto, publico, ruta: publico === "ruta" ? ruta : "" } }, (x) => `Enviada a ${personas(Number(x))}`)) {
        setF(VACIA); setFoto(null);
        await qc.invalidateQueries({ queryKey: llave });
      }
    } finally { setSubiendo(false); setConfirma(false); }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader><CardTitle className="text-base">Nueva promoción</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            <div><Label htmlFor="titulo">Título</Label><Input id="titulo" maxLength={50} className="mt-1" placeholder="Préstamos sin aval esta semana" value={f.titulo} onChange={(e) => pon("titulo", e.target.value)} /></div>
            <div><div className="flex justify-between"><Label htmlFor="mensaje">Mensaje</Label><span className="text-xs tabular-nums text-muted-foreground">{f.mensaje.length} de 200</span></div><Textarea id="mensaje" rows={3} maxLength={200} className="mt-1" placeholder="Pide hasta $5,000 y te lo entregamos el mismo día." value={f.mensaje} onChange={(e) => pon("mensaje", e.target.value)} /></div>
            <div>
              <Label htmlFor="foto">Foto (opcional)</Label>
              <div className="mt-1 flex items-center gap-3">
                <label className="flex h-11 cursor-pointer items-center gap-2 rounded-md border bg-background px-4 text-sm font-medium focus-within:ring-2 focus-within:ring-ring hover:bg-muted"><ImagePlus className="h-4 w-4" />{foto ? "Cambiar foto" : "Elegir foto"}<input id="foto" type="file" accept="image/*" className="sr-only" onChange={(e) => { void elegirFoto(e.target.files?.[0]); e.target.value = ""; }} /></label>
                {foto && <Button type="button" variant="ghost" onClick={() => setFoto(null)}><X className="mr-1 h-4 w-4" />Quitar</Button>}
              </div>
            </div>
            <div><p className="text-sm font-medium">Botón</p><div role="radiogroup" aria-label="Botón" className="mt-2 flex flex-wrap gap-2">{BOTONES.map(([k, t]) => <Opcion key={k} activa={f.boton === k} onClick={() => pon("boton", k)}>{t}</Opcion>)}</div>
              {f.boton === "prestamo" && <p className="mt-2 text-xs text-muted-foreground">Quien todavía no puede renovar le escribe a la oficina.</p>}</div>
            <div><p className="text-sm font-medium">¿A quién?</p>
              <div role="radiogroup" aria-label="¿A quién?" className="mt-2 flex flex-wrap gap-2">
                {GRUPOS.map(([k, t]) => <Opcion key={k} activa={publico === k} onClick={() => setPublico(k)}>{t} ({data.publico[k][0]})</Opcion>)}
                {data.rutas.length > 0 && <Opcion activa={publico === "ruta"} onClick={() => { setPublico("ruta"); if (!ruta) setRuta(data.rutas[0].id); }}>Una ruta</Opcion>}
              </div>
              {publico === "ruta" && <select aria-label="Ruta" value={ruta} onChange={(e) => setRuta(e.target.value)} className="mt-2 h-11 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm">{data.rutas.map((r) => <option key={r.id} value={r.id}>{r.nombre} ({r.cuantos[0]})</option>)}</select>}
            </div>
            <div><Label htmlFor="vence">Termina el (opcional)</Label><Input id="vence" type="date" min={hoyNegocio()} className="mt-1 max-w-[200px]" value={f.vence} onChange={(e) => pon("vence", e.target.value)} /><p className="mt-1 text-xs text-muted-foreground">Sin fecha, se queda 14 días en el inicio de su app.</p></div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="text-sm">{n > 0 ? <><b>{personas(n)}</b> {n === 1 ? "la ve" : "la ven"} en su app y a <b>{conAviso}</b> {conAviso === 1 ? "le" : "les"} suena en el teléfono</> : <span className="text-muted-foreground">Nadie de ese grupo usa la app todavía</span>}</p>
              <Button disabled={!!falta || ocupado || subiendo} title={falta ?? undefined} onClick={() => setConfirma(true)}><Send className="mr-2 h-4 w-4" />Enviar</Button>
            </div>
          </CardContent>
        </Card>
        <div className="space-y-3 rounded-2xl bg-[#161619] p-5 lg:self-start" aria-label="Así la ven tus clientes">
          <p className="text-sm font-semibold text-[#B4B5BD]">Así les llega</p>
          <div className="flex items-start gap-3 rounded-2xl bg-white p-3.5 text-[#161619]"><span aria-hidden style={{ background: color }} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-bold uppercase text-white">{empresaNombre?.trim().charAt(0)}</span><p className="min-w-0 text-sm leading-snug"><b className="block break-words">{f.titulo || "Título"}</b><span className="line-clamp-2 break-words">{f.mensaje || "Mensaje"}</span></p></div>
          <p className="pt-2 text-sm font-semibold text-[#B4B5BD]">Así se ve al abrirla</p>
          <div className="overflow-hidden rounded-[24px] bg-white text-[#161619]">
            {vista && <img src={vista} alt="" className="max-h-56 w-full object-cover" />}
            <div className="space-y-2 p-5"><p className="break-words text-xl font-bold leading-tight tracking-tight">{f.titulo || "Título"}</p><p className="whitespace-pre-line break-words text-sm leading-relaxed">{f.mensaje || "Mensaje"}</p>{f.vence && <p className="text-xs text-[#5F6169]">Hasta el {fmtDate(f.vence, "d 'de' MMMM")}</p>}
              {f.boton !== "ninguno" && <span style={{ background: color }} className="mt-2 flex h-12 items-center justify-center rounded-2xl text-sm font-bold text-white">{f.boton === "prestamo" ? "Ver cuánto me prestan" : "Me interesa"}</span>}</div>
          </div>
        </div>
      </div>
      {data.promos.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Enviadas</CardTitle></CardHeader>
          <ul className="divide-y border-t">
            {data.promos.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 px-6 py-4">
                <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
                  {p.foto && <img src={fotoPromo(p.foto)} alt="" loading="lazy" className="h-12 w-16 shrink-0 rounded-lg bg-muted object-cover" />}
                  <div className="min-w-0"><p className="truncate font-semibold">{p.titulo}</p><p className="text-xs text-muted-foreground">{fmtDate(p.fecha)} · {p.publico === "ruta" ? p.ruta ?? "Ruta eliminada" : GRUPOS.find(([k]) => k === p.publico)?.[1]}{p.retirada ? " · Quitada" : p.vence && p.vence < hoyNegocio() ? " · Terminó" : ""}</p></div>
                </div>
                <dl className="grid w-full grid-cols-4 gap-3 text-center sm:w-auto sm:gap-6">
                  {([["La ven", p.personas], ["Sonó", p.avisados], ["Abrieron", p.abrieron], ["Pidieron", p.pidieron]] as const).map(([t, v]) => <div key={t} className="flex flex-col-reverse"><dt className="text-xs text-muted-foreground">{t}</dt><dd className="kpi-num text-lg font-bold tabular-nums">{v}</dd></div>)}
                </dl>
                <Button variant="outline" size="sm" disabled={p.retirada || ocupado} onClick={() => setQuitar(p)} className={cn("w-full sm:w-auto", p.retirada && "sm:invisible hidden sm:inline-flex")}>Quitar</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ConfirmDialog open={confirma} onOpenChange={setConfirma} title={`¿Enviar a ${personas(n)}?`} description={`«${f.titulo.trim()}» les sale en su app en este momento. No se puede corregir después, solo quitar.`} confirmLabel="Enviar" loading={subiendo || ocupado} onConfirm={() => void enviar()} />
      <ConfirmDialog open={!!quitar} onOpenChange={(o) => !o && setQuitar(null)} title="¿Quitar esta promoción?" description="Tus clientes dejan de verla en su app." confirmLabel="Quitar" loading={ocupado}
        onConfirm={() => void hacer("app_cliente_promo_quitar", { p_id: quitar!.id }, "Promoción quitada").then(() => { setQuitar(null); return qc.invalidateQueries({ queryKey: llave }); })} />
    </div>
  );
}
