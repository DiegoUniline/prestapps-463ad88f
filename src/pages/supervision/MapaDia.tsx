import { useMemo } from "react";
import { MapContainer, Marker, Polyline, Popup, TileLayer } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MARCA } from "@/config/marca";
import type { Movimiento } from "@/lib/supervision";

const punto = (n: number, m: Movimiento) => L.divIcon({
  className: "",
  html: `<div style="width:26px;height:26px;border-radius:50%;background:${m.lejos ? "#dc2626" : m.tipo === "pago" ? MARCA.colorPrincipal : "#161619"};color:#fff;display:flex;align-items:center;justify-content:center;font:700 11px Inter,system-ui;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)">${n}</div>`,
  iconSize: [26, 26], iconAnchor: [13, 13],
});

export default function MapaDia({ movs }: { movs: Movimiento[] }) {
  const puntos = useMemo(() => movs.map((m) => [Number(m.lat), Number(m.lng)] as [number, number]), [movs]);
  return (
    <div className="isolate h-64 overflow-hidden rounded-lg border border-border/70">
      <MapContainer bounds={L.latLngBounds(puntos).pad(0.15)} boundsOptions={{ maxZoom: 16 }} style={{ height: "100%", width: "100%" }}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Polyline positions={puntos} pathOptions={{ color: "#161619", weight: 2, opacity: 0.45, dashArray: "4 6" }} />
        {movs.map((m, i) => <Marker key={m.id} position={puntos[i]} icon={punto(i + 1, m)}><Popup>{m.cliente}</Popup></Marker>)}
      </MapContainer>
    </div>
  );
}
