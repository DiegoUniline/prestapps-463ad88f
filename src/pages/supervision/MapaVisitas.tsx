import { useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MARCA } from "@/config/marca";
import { ESTADOS, horaCorta, iniciales, type ClienteHoy, type Integrante, type Movimiento } from "@/lib/supervision";
import { $$ } from "@/lib/utils";

type Punto = [number, number];

const pin = (c: ClienteHoy, elegido: boolean) => {
  const e = ESTADOS[c.estado], t = elegido ? 34 : 24, falta = c.estado === "falta";
  return L.divIcon({
    className: "", iconSize: [t, t], iconAnchor: [t / 2, t / 2],
    html: `<div style="width:${t}px;height:${t}px;border-radius:50%;background:${falta ? "#fff" : e.color};color:${c.estado === "pago" ? "#fff" : "#161619"};border:${falta ? `3px ${c.aprox ? "dashed" : "solid"} #52525b` : "2px solid #fff"};display:flex;align-items:center;justify-content:center;font:800 ${t / 2}px Inter,system-ui;box-shadow:0 2px 6px rgba(0,0,0,.35)${elegido ? `,0 0 0 4px ${MARCA.colorPrincipal}` : ""}">${e.signo}</div>`,
  });
};
const persona = (nombre: string) => L.divIcon({
  className: "", iconSize: [38, 38], iconAnchor: [19, 44],
  html: `<div style="width:38px;height:38px;border-radius:12px 12px 12px 3px;transform:rotate(-45deg);background:${MARCA.colorPrincipal};border:3px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center"><span style="transform:rotate(45deg);color:#fff;font:800 12px Inter,system-ui">${iniciales(nombre).replace(/[^\p{L}\d]/gu, "")}</span></div>`,
});

/** Abre en abanico los que caen en el mismo lugar para que se puedan tocar todos. */
function separar(clientes: ClienteHoy[]): Map<string, Punto> {
  const grupos = new Map<string, ClienteHoy[]>();
  for (const c of clientes) if (c.lat && c.lng) { const k = `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`; grupos.set(k, [...(grupos.get(k) ?? []), c]); }
  const r = new Map<string, Punto>();
  for (const g of grupos.values()) g.forEach((c, i) => {
    const radio = i ? 0.00022 * Math.sqrt(i) : 0, ang = i * 2.4;
    r.set(c.id, [c.lat! + radio * Math.sin(ang), c.lng! + radio * Math.cos(ang)]);
  });
  return r;
}

function Encuadre({ puntos, clave }: { puntos: Punto[]; clave: string }) {
  const map = useMap();
  const hecho = useRef("");
  useEffect(() => {
    if (!puntos.length || hecho.current === clave) return;
    hecho.current = clave;
    map.fitBounds(L.latLngBounds(puntos), { padding: [40, 40], maxZoom: 15 });
  }, [map, puntos, clave]);
  return null;
}
function IrA({ punto }: { punto?: Punto }) {
  const map = useMap();
  const [lat, lng] = punto ?? [];
  useEffect(() => { if (lat != null && lng != null) map.setView([lat, lng], Math.max(map.getZoom(), 16)); }, [map, lat, lng]);
  return null;
}

/** Los clientes del día por estado, el último punto de cada cobrador y, si se elige a uno, su recorrido. */
export default function MapaVisitas({ clientes, equipo, recorrido, elegido, elegir, vista }: {
  clientes: ClienteHoy[]; equipo: Integrante[]; recorrido: Movimiento[]; elegido: string | null; elegir: (id: string) => void;
  /** Al cambiar, el mapa vuelve a encuadrar todo. */ vista: string;
}) {
  const lugar = useMemo(() => separar(clientes), [clientes]);
  const gente = equipo.filter((p) => p.punto);
  const camino = recorrido.filter((m) => !m.anulado && m.lat && m.lng).map((m) => [Number(m.lat), Number(m.lng)] as Punto);
  const puntos = useMemo(() => [...lugar.values(), ...equipo.flatMap((p) => (p.punto ? [[p.punto.lat, p.punto.lng] as Punto] : []))], [lugar, equipo]);
  return (
    <MapContainer center={[19.4326, -99.1332]} zoom={11} style={{ height: "100%", width: "100%" }}>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Encuadre puntos={puntos} clave={vista} />
      <IrA punto={elegido ? lugar.get(elegido) : undefined} />
      {camino.length > 1 && <Polyline positions={camino} pathOptions={{ color: MARCA.colorPrincipal, weight: 3, opacity: 0.7, dashArray: "2 8", lineCap: "round" }} />}
      {clientes.map((c) => {
        const p = lugar.get(c.id);
        return p && (
          <Marker key={c.id} position={p} icon={pin(c, c.id === elegido)} title={c.cliente} zIndexOffset={c.id === elegido ? 2000 : c.estado === "falta" ? 0 : 500} eventHandlers={{ click: () => elegir(c.id) }}>
            <Popup>
              <b>{c.cliente}</b><br />
              {c.estado === "pago" ? `Abonó ${$$(c.cobradoHoy)}` : c.estado === "sinPago" ? "Visitado, no abonó" : "Falta visitarlo"}{c.debe > 0 && ` · Debe ${$$(c.debe)}`}<br />
              {c.aprox && <>Ubicación de su último pago<br /></>}
              <Link to={`/prestamos/${c.id}`}>Ver préstamo</Link>
            </Popup>
          </Marker>
        );
      })}
      {gente.map((p) => (
        <Marker key={p.id} position={[p.punto!.lat, p.punto!.lng]} icon={persona(p.nombre)} title={p.nombre} zIndexOffset={1000}>
          <Popup><b>{p.nombre}</b><br />Último registro {horaCorta(p.punto!.hora)}<br />{$$(p.cobrado)} cobrados</Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
