import { useEffect, useMemo, useState } from "react";
import { Camera, Loader2, MapPin, X } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { useUbicacion } from "@/hooks/useUbicacion";
import { hoyNegocio, sumarDias } from "@/lib/fechaNegocio";
import { comprimirImagen } from "@/lib/imagen";
import { capturar } from "@/lib/cola";
import { repartirPromesa } from "@/lib/reparto";
import { montoSugerido, MOTIVOS, type Parada } from "@/lib/ruta";
import { errorMessage } from "@/lib/utils";
import { Ficha, Hoja } from "./piezas";

const aBase64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};

export function HojaVisita({ parada: p, cerrar }: { parada: Parada; cerrar: () => void }) {
  const { empresaId } = useEmpresa();
  const { ubicacion, buscando } = useUbicacion();
  const hoy = hoyNegocio();
  const viernes = useMemo(() => {
    const dia = new Date(`${hoy}T12:00:00Z`).getUTCDay();
    return sumarDias(hoy, (5 - dia + 7) % 7 || 7);
  }, [hoy]);
  const manana = sumarDias(hoy, 1);
  const [motivo, setMotivo] = useState("");
  const [fecha, setFecha] = useState(manana);
  const [otro, setOtro] = useState(false);
  const [monto, setMonto] = useState(String(p.debe > 0 ? p.debe : p.creditos ? montoSugerido(p, hoy) : p.cuotaMonto));
  const [nota, setNota] = useState("");
  const [foto, setFoto] = useState<File | null>(null);
  const [guardando, setGuardando] = useState(false);
  const vista = useMemo(() => (foto ? URL.createObjectURL(foto) : null), [foto]);
  useEffect(() => () => { if (vista) URL.revokeObjectURL(vista); }, [vista]);

  const promete = motivo === "promesa_pago";
  const listo = !!motivo && (!promete || (Number(monto) > 0 && Number(monto) <= p.saldo + 0.005 && fecha >= hoy));

  const guardar = async () => {
    setGuardando(true);
    try {
      // Con varios créditos la visita queda en todos; la promesa, en los que alcanza a cubrir.
      const vigentes = p.creditos?.filter((c) => c.saldo > 0) ?? [];
      const abonos = promete ? repartirPromesa(Number(monto), vigentes) : null;
      const partes = vigentes.filter((c) => !abonos || abonos[c.id] > 0)
        .map((c) => ({ p_prestamo_id: c.id, p_cuota_id: c.cuotaId, p_monto_promesa: abonos ? abonos[c.id] : null }));
      const { estado } = await capturar({
        tipo: "visita", prestamoId: partes[0]?.p_prestamo_id ?? p.id, cliente: p.cliente, foto: foto ? await aBase64(await comprimirImagen(foto, 1280, 0.55)) : undefined,
        args: {
          ...(partes.length > 1 && { p_partes: partes }),
          p_cliente_id: p.clienteId || null, p_resultado: motivo, p_notas: nota || null, p_cuota_id: partes.length ? partes[0].p_cuota_id : p.cuotaId,
          p_monto_promesa: promete ? Number(monto) : null, p_fecha_promesa: promete ? fecha : null,
          p_gps_lat: ubicacion?.lat ?? null, p_gps_lng: ubicacion?.lng ?? null, p_gps_precision: ubicacion?.precision ?? null,
          p_foto: foto ? `${empresaId}/${crypto.randomUUID()}.webp` : null,
        },
      });
      if (estado === "guardado") toast.success(promete ? "Promesa guardada" : "Visita guardada");
      else toast.info("Guardado en el teléfono. Se subirá al volver la señal");
      cerrar();
    } catch (err) {
      toast.error(errorMessage(err) || "No se pudo guardar la visita");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Hoja abierta cerrar={cerrar} titulo={p.cliente} detalle={p.creditos ? `¿Qué pasó en la visita? Se anota en sus ${p.creditos.filter((c) => c.saldo > 0).length} créditos` : "¿Qué pasó en la visita?"}>
      <div className="grid grid-cols-2 gap-2">
        {MOTIVOS.map((m) => <Ficha key={m.valor} className="h-14" activa={motivo === m.valor} onClick={() => setMotivo(m.valor)}>{m.texto}</Ficha>)}
      </div>
      {promete && (
        <div className="mt-4 space-y-3 rounded-2xl bg-muted/50 p-3">
          <div className="flex gap-2">
            <Ficha className="flex-1 bg-background aria-pressed:bg-primary" activa={!otro && fecha === manana} onClick={() => { setOtro(false); setFecha(manana); }}>Mañana</Ficha>
            {viernes !== manana && <Ficha className="flex-1 bg-background aria-pressed:bg-primary" activa={!otro && fecha === viernes} onClick={() => { setOtro(false); setFecha(viernes); }}>Viernes</Ficha>}
            <Ficha className="flex-1 bg-background aria-pressed:bg-primary" activa={otro} onClick={() => setOtro(true)}>Otro día</Ficha>
          </div>
          {otro && <Input type="date" aria-label="Fecha prometida" min={hoy} value={fecha} onChange={(e) => setFecha(e.target.value)} className="h-12 bg-background text-base" />}
          <label className="flex items-center gap-3 text-sm font-medium">Monto
            <Input type="number" inputMode="decimal" min="0" step="0.01" value={monto} onChange={(e) => setMonto(e.target.value)} className="h-12 flex-1 bg-background text-base" />
          </label>
        </div>
      )}
      <Textarea aria-label="Nota" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (opcional)" rows={2} maxLength={500} className="mt-3 text-base" />
      <div className="mt-3 flex items-center gap-3">
        {vista ? (
          <div className="relative">
            <img src={vista} alt="Foto de la visita" className="h-16 w-16 rounded-xl object-cover" />
            <button type="button" aria-label="Quitar foto" onClick={() => setFoto(null)} className="absolute -right-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full border bg-background"><X className="h-4 w-4" /></button>
          </div>
        ) : (
          <label className="flex h-12 cursor-pointer items-center gap-2 rounded-xl bg-muted px-4 text-sm font-semibold">
            <Camera className="h-5 w-5" />Agregar foto
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} />
          </label>
        )}
        <p className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5 shrink-0" />
          {ubicacion ? `Ubicación lista, ±${ubicacion.precision} m` : buscando ? "Buscando ubicación" : "Se guardará sin ubicación"}</p>
      </div>
      <button type="button" disabled={!listo || guardando} onClick={guardar}
        className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-50">
        {guardando && <Loader2 className="h-5 w-5 animate-spin" />}Guardar visita
      </button>
    </Hoja>
  );
}
