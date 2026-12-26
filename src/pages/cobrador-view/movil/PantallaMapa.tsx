import { useEffect, useMemo, useState } from "react";
import { MapContainer, Marker, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useQueryClient } from "@tanstack/react-query";
import { Crosshair, MapPinPlus } from "lucide-react";
import { toast } from "sonner";
import { MARCA } from "@/config/marca";
import type { Ubicacion } from "@/hooks/useUbicacion";
import { rpc } from "@/lib/supabaseQuery";
import { distanciaKm, ordenar, puntoDe, refrescarRutaPrestamo, urlMaps, urlWaze, type Orden, type Parada } from "@/lib/ruta";
import { cn } from "@/lib/utils";
import { Aviso, Ficha, TarjetaParada } from "./piezas";

const pin = (n: number, elegida: boolean, tarde: boolean) => L.divIcon({
  className: "",
  html: `<div style="width:32px;height:32px;border-radius:50%;background:${elegida ? "#161619" : tarde ? "#dc2626" : MARCA.colorPrincipal};color:#fff;display:flex;align-items:center;justify-content:center;font:700 13px Inter,system-ui;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35)">${n}</div>`,
  iconSize: [32, 32], iconAnchor: [16, 16],
});
const aquiIcon = L.divIcon({ className: "", html: '<div style="width:18px;height:18px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 6px rgba(37,99,235,.2)"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });

function Encuadre({ puntos }: { puntos: [number, number][] }) {
  const map = useMap();
  const clave = puntos.map((p) => p.join()).sort().join("|");
  useEffect(() => {
    if (clave) map.fitBounds(L.latLngBounds(clave.split("|").map((x) => x.split(",").map(Number) as [number, number])), { padding: [36, 36], maxZoom: 16 });
  }, [map, clave]);
  return null;
}

export default function PantallaMapa({ paradas, hoy, ubicacion, buscando, leer, onCobrar, onVisita, onVer }: {
  paradas: Parada[]; hoy: string; ubicacion: Ubicacion | null; buscando: boolean; leer: () => void;
  onCobrar: (p: Parada) => void; onVisita: (p: Parada) => void; onVer: (prestamoId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [orden, setOrden] = useState<Orden>("cercania");
  const [elegidaId, setElegida] = useState<string | null>(null);
  const lista = useMemo(() => ordenar(paradas, orden, ubicacion), [paradas, orden, ubicacion]);
  const conPunto = lista.filter(puntoDe);
  const elegida = lista.find((p) => p.id === elegidaId) ?? lista[0];
  const km = (p: Parada) => { const q = puntoDe(p); return q && ubicacion ? distanciaKm(ubicacion, q) : null; };

  const guardarAqui = async (p: Parada) => {
    if (!ubicacion || !confirm(`¿Estás en el domicilio de ${p.cliente}? Se guardará este punto.`)) return;
    const { error } = await rpc("cliente_guardar_ubicacion", { p_cliente: p.clienteId, p_lat: ubicacion.lat, p_lng: ubicacion.lng });
    if (error) { toast.error(error.message); return; }
    (p.creditos ?? [p]).forEach((c) => refrescarRutaPrestamo(queryClient, c.id));
    toast.success("Ubicación guardada");
  };

  if (!elegida) return <Aviso titulo="Ruta terminada">No te quedan visitas pendientes hoy.</Aviso>;
  const n = lista.indexOf(elegida) + 1;
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Ficha className="flex-1" activa={orden === "cercania"} onClick={() => { setOrden("cercania"); setElegida(null); if (!ubicacion) leer(); }}>Cercanía</Ficha>
        <Ficha className="flex-1" activa={orden === "atraso"} onClick={() => { setOrden("atraso"); setElegida(null); }}>Atraso</Ficha>
        <Ficha className="flex-1" activa={orden === "promesas"} onClick={() => { setOrden("promesas"); setElegida(null); }}>Promesas</Ficha>
        <button type="button" aria-label="Actualizar mi ubicación" onClick={leer} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted"><Crosshair className={cn("h-5 w-5", buscando && "animate-spin")} /></button>
      </div>
      {orden === "cercania" && !ubicacion && !buscando && <p className="text-xs text-muted-foreground">Sin tu ubicación se ordena por atraso. Permite el acceso y toca la mira.</p>}
      {conPunto.length > 0 && (
        <div className="isolate overflow-hidden rounded-2xl border border-border/70">
          <MapContainer center={[puntoDe(conPunto[0])!.lat, puntoDe(conPunto[0])!.lng]} zoom={13} zoomControl={false} style={{ height: "36dvh", width: "100%" }}>
            <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            <Encuadre puntos={conPunto.map((p) => [puntoDe(p)!.lat, puntoDe(p)!.lng])} />
            {ubicacion && <Marker position={[ubicacion.lat, ubicacion.lng]} icon={aquiIcon} />}
            {conPunto.map((p) => (
              <Marker key={p.id} position={[puntoDe(p)!.lat, puntoDe(p)!.lng]} title={p.cliente} zIndexOffset={p === elegida ? 1000 : 0}
                icon={pin(lista.indexOf(p) + 1, p === elegida, p.atraso > 0)} eventHandlers={{ click: () => setElegida(p.id) }} />
            ))}
          </MapContainer>
        </div>
      )}
      <TarjetaParada p={elegida} hoy={hoy} numero={n} km={km(elegida)} onCobrar={() => onCobrar(elegida)} onVisita={() => onVisita(elegida)} onVer={onVer} />
      <div className="flex gap-2">
        <a href={urlMaps(elegida)} target="_blank" rel="noreferrer" className="flex h-12 flex-1 items-center justify-center rounded-xl bg-muted text-sm font-semibold">Abrir en Maps</a>
        <a href={urlWaze(elegida)} target="_blank" rel="noreferrer" className="flex h-12 flex-1 items-center justify-center rounded-xl bg-muted text-sm font-semibold">Abrir en Waze</a>
      </div>
      {!puntoDe(elegida) && ubicacion && ubicacion.precision <= 60 && (
        <button type="button" onClick={() => guardarAqui(elegida)} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm font-semibold">
          <MapPinPlus className="h-5 w-5" />Estoy en su domicilio: guardar punto
        </button>
      )}
      <ol className="divide-y divide-border/60 rounded-2xl border border-border/70 bg-card">
        {lista.map((p, i) => (
          <li key={p.id}>
            <button type="button" onClick={() => { setElegida(p.id); window.scrollTo({ top: 0, behavior: "smooth" }); }} className={cn("flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left text-sm", p === elegida && "bg-muted/60")}>
              <span className="w-6 shrink-0 text-muted-foreground tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{p.cliente}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{km(p) != null ? `${km(p)!.toFixed(1)} km` : puntoDe(p) ? "" : "Sin punto"}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
