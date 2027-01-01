import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Home, Map as MapIcon, Search, User, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { PrestamoQuickDrawer } from "@/components/cobranza/PrestamoQuickDrawer";
import { PagoModal } from "@/components/PagoModal";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useUbicacion } from "@/hooks/useUbicacion";
import { fechaNegocio, hoyNegocio } from "@/lib/fechaNegocio";
import { traerMiJornada } from "@/lib/jornada";
import { agrupar, grupoDe, montoSugerido, ordenar, ponerAlDia, proyectar, rutaHoyOpts, type Parada } from "@/lib/ruta";
import { useBoveda } from "@/lib/boveda";
import { useCola } from "@/lib/cola";
import { useUIStore } from "@/stores/uiStore";
import { $$, cn, fmtDateTime } from "@/lib/utils";
import { useCajasAll, usePerfilCobrador } from "../hooks";
import { cuotasPorCobrar, type CuotaPago } from "../cuotas";
import { TabPerfil } from "../TabPerfil";
import { AjustesEquipo } from "./AjustesEquipo";
import { HojaCobro } from "./HojaCobro";
import { HojaCobroVarios } from "./HojaCobroVarios";
import { HojaCola } from "./HojaCola";
import { HojaPin } from "./HojaPin";
import { HojaRenovar } from "./HojaRenovar";
import { HojaVisita } from "./HojaVisita";
import { PantallaCaja } from "./PantallaCaja";
import { Aviso, Ficha, TarjetaParada } from "./piezas";
import { useComprobante } from "./useComprobante";

const PantallaMapa = lazy(() => import("./PantallaMapa"));

type Pantalla = "hoy" | "mapa" | "buscar" | "caja" | "perfil";
/** Enlaces anteriores (?view=…) a la pantalla que los reemplaza. */
const VISTAS: Record<string, Pantalla> = {
  hoy: "hoy", resumen: "hoy", cobranza: "hoy", mapa: "mapa", ruta: "mapa", buscar: "buscar", cartera: "buscar", historial: "buscar", caja: "caja", pagos: "caja", perfil: "perfil",
};
const MENU = [
  { id: "hoy", texto: "Hoy", icono: Home },
  { id: "mapa", texto: "Mapa", icono: MapIcon },
  { id: "buscar", texto: "Buscar", icono: Search },
  { id: "caja", texto: "Caja", icono: Wallet },
] as const;
const sinAcentos = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function RutaMovil({ empresaId, cobradorId, email }: { empresaId: string; cobradorId: string | null; email?: string }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const pantalla = VISTAS[params.get("view") || "hoy"] ?? "hoy";
  const ir = (p: Pantalla) => { setParams({ view: p }, { replace: true }); window.scrollTo(0, 0); };

  const hoy = hoyNegocio();
  const { data: ruta, dataUpdatedAt, isLoading, error, refetch } = useQuery({ ...rutaHoyOpts(empresaId, cobradorId), enabled: !!empresaId });
  const pendientes = useCola((s) => s.items);
  const enLinea = useUIStore((s) => s.isOnline);
  const boveda = useBoveda((s) => s.estado);
  const comprobante = useComprobante();
  const paradas = useMemo(() => {
    const dia = fechaNegocio(new Date(dataUpdatedAt || Date.now()));
    return ruta && agrupar(ruta.map((p) => proyectar(ponerAlDia(p, dia, hoy), pendientes, hoy)));
  }, [ruta, dataUpdatedAt, pendientes, hoy]);
  const conProblema = pendientes.filter((p) => p.error).length;
  const { data: cajas = [] } = useCajasAll(empresaId);
  const { data: mia } = useQuery({ queryKey: ["mi-jornada"], queryFn: traerMiJornada, enabled: !!cobradorId || pantalla === "caja" });
  const gps = useUbicacion(pantalla === "mapa" || pantalla === "caja");

  const [filtro, setFiltro] = useState<"pendiente" | "promesa" | "listo">("pendiente");
  const [texto, setTexto] = useState("");
  const [cobro, setCobro] = useState<Parada | null>(null);
  const [visita, setVisita] = useState<Parada | null>(null);
  const [renovar, setRenovar] = useState<Parada | null>(null);
  const [ver, setVer] = useState<string | null>(null);
  const [hoja, setHoja] = useState<"cola" | "pin" | null>(null);
  const [completo, setCompleto] = useState<{ parada: Parada; cuotas: CuotaPago[]; abono?: number } | null>(null);

  const grupos = useMemo(() => {
    const g = { pendiente: [] as Parada[], promesa: [] as Parada[], listo: [] as Parada[] };
    for (const p of ordenar(paradas ?? [], "atraso", null)) { const k = grupoDe(p, hoy); if (k) g[k].push(p); }
    return g;
  }, [paradas, hoy]);
  const porCobrar = grupos.pendiente.reduce((s, p) => s + montoSugerido(p, hoy), 0);
  const cobrado = (paradas ?? []).reduce((s, p) => s + p.cobradoHoy, 0);
  const total = grupos.pendiente.length + grupos.listo.length;
  // El efectivo sin subir ya está en la bolsa aunque el servidor no lo sepa.
  const enMano = Number(mia?.limites?.enMano ?? 0) + pendientes.reduce((s, p) => s + (p.tipo === "pago" && p.args.p_metodo === "Efectivo" ? Number(p.args.p_monto) : 0), 0);
  const { tope, meta } = mia?.limites ?? {};
  const encontrados = useMemo(() => {
    const q = sinAcentos(texto.trim());
    const n = q.replace(/\D/g, "");
    return (paradas ?? []).filter((p) => !q || sinAcentos(`${p.cliente} ${(p.creditos ?? [p]).map((c) => c.folio ?? "").join(" ")} ${p.direccion ?? ""}`).includes(q) || (n.length >= 4 && !!p.telefono?.replace(/\D/g, "").includes(n)))
      .sort((a, b) => a.cliente.localeCompare(b.cliente));
  }, [paradas, texto]);

  const abrirCompleto = async (p: Parada, abono?: number) => {
    setCobro(null);
    try {
      setCompleto({ parada: p, cuotas: await cuotasPorCobrar(p.id), abono });
    } catch {
      toast.error("No se pudieron cargar las cuotas");
    }
  };
  const tarjeta = (p: Parada) => <TarjetaParada key={p.id} p={p} hoy={hoy} onCobrar={() => setCobro(p)} onVisita={() => setVisita(p)} onVer={setVer} onRenovar={enLinea ? setRenovar : undefined} />;

  const cargando = !ruta && !enLinea ? <Aviso titulo="Sin conexión">No hay una ruta de las últimas 24 horas en este teléfono. Se cargará al volver la señal.</Aviso> : isLoading ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36 w-full rounded-2xl" />)}</div>
    : error && !ruta ? <div><Aviso titulo="No se pudo cargar la ruta">Revisa tu conexión.</Aviso><button type="button" onClick={() => refetch()} className="mt-3 h-12 w-full rounded-xl bg-muted text-sm font-semibold">Reintentar</button></div> : null;

  return (
    <div className="space-y-3 pb-4">
      {(pendientes.length > 0 || (!enLinea && ruta)) && (
        <button type="button" onClick={() => setHoja("cola")} className={cn("flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-4 text-left text-[13px] font-semibold", conProblema ? "bg-destructive/10 text-destructive" : "bg-muted")}>
          <span>{conProblema ? `${conProblema} ${conProblema === 1 ? "registro necesita" : "registros necesitan"} revisión` : pendientes.length ? `${pendientes.length} por subir` : "Trabajando sin conexión"}</span>
          {!enLinea && dataUpdatedAt > 0 && <span className="font-normal text-muted-foreground">Datos de {fmtDateTime(new Date(dataUpdatedAt).toISOString())}</span>}
        </button>
      )}
      {pantalla === "hoy" && (cargando ?? (
        <>
          <section className="rounded-3xl bg-[#161619] p-5 text-white">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[13px] text-white/60">Por cobrar hoy</p>
                <p className="kpi-num text-4xl font-bold tabular-nums">{$$(porCobrar)}</p>
              </div>
              <button type="button" aria-label="Mi perfil" onClick={() => ir("perfil")} className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10"><User className="h-5 w-5" /></button>
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${total ? (grupos.listo.length / total) * 100 : 0}%` }} /></div>
            <p className="mt-2 flex justify-between text-[13px] text-white/70"><span>{grupos.listo.length} de {total} visitados</span><span>Cobrado <b className="text-white">{$$(cobrado)}</b>{meta ? ` de ${$$(meta)}` : ""}</span></p>
          </section>
          {tope != null && enMano > tope && (
            <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-[13px] font-semibold text-destructive">Traes {$$(enMano)} en efectivo y tu tope es {$$(tope)}. Entrega o deposita en cuanto puedas.</p>
          )}
          {cobradorId && mia && !mia.jornada && (
            <button type="button" onClick={() => ir("caja")} className="flex min-h-12 w-full items-center justify-between rounded-2xl border border-primary/40 bg-primary/5 px-4 text-left text-sm font-semibold">
              Aún no abres tu caja <span className="text-primary">Abrir</span>
            </button>
          )}
          {boveda === "sin_pin" && enLinea && (
            <button type="button" onClick={() => setHoja("pin")} className="flex min-h-12 w-full items-center justify-between rounded-2xl border border-border/70 bg-card px-4 text-left text-sm font-semibold">
              Abre tu ruta sin señal <span className="text-primary">Crear PIN</span>
            </button>
          )}
          <div className="flex gap-2">
            <Ficha className="flex-1" activa={filtro === "pendiente"} onClick={() => setFiltro("pendiente")}>Pendientes {grupos.pendiente.length}</Ficha>
            <Ficha className="flex-1" activa={filtro === "promesa"} onClick={() => setFiltro("promesa")}>Promesas {grupos.promesa.length}</Ficha>
            <Ficha className="flex-1" activa={filtro === "listo"} onClick={() => setFiltro("listo")}>Listos {grupos.listo.length}</Ficha>
          </div>
          {grupos[filtro].length ? grupos[filtro].map(tarjeta)
            : filtro === "pendiente" ? <Aviso titulo={total ? "Terminaste tu ruta" : "Hoy no tienes cobros"}>Busca a un cliente si quiere adelantar un pago.</Aviso>
            : filtro === "promesa" ? <Aviso titulo="Sin promesas para otros días" /> : <Aviso titulo="Aún no visitas a nadie" />}
        </>
      ))}

      {pantalla === "mapa" && (cargando ?? (
        <Suspense fallback={<Skeleton className="h-80 w-full rounded-2xl" />}>
          <PantallaMapa paradas={grupos.pendiente} hoy={hoy} ubicacion={gps.ubicacion} buscando={gps.buscando} leer={gps.leer} onCobrar={setCobro} onVisita={setVisita} onVer={setVer} />
        </Suspense>
      ))}

      {pantalla === "buscar" && (
        <>
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <Input value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Buscar cliente" placeholder="Nombre, teléfono, folio o dirección" className="h-12 rounded-2xl pl-11 pr-11 text-base" />
            {texto && <button type="button" aria-label="Limpiar" onClick={() => setTexto("")} className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center"><X className="h-5 w-5" /></button>}
          </div>
          {cargando ?? (encontrados.length ? (
            <>
              <p className="px-1 text-xs text-muted-foreground">{encontrados.length} {encontrados.length === 1 ? "cliente" : "clientes"}</p>
              {encontrados.slice(0, 40).map(tarjeta)}
              {encontrados.length > 40 && <p className="px-1 text-center text-xs text-muted-foreground">Se muestran 40. Escribe algo para acotar.</p>}
            </>
          ) : <Aviso titulo="Sin resultados">{texto ? "Prueba con otra parte del nombre." : "No tienes préstamos asignados."}</Aviso>)}
        </>
      )}

      {pantalla === "caja" && <PantallaCaja faltan={cobradorId ? grupos.pendiente : []} verFaltan={() => { setFiltro("pendiente"); ir("hoy"); }} ubicacion={gps.ubicacion} comprobante={comprobante} verPendientes={() => setHoja("cola")} />}
      {pantalla === "perfil" && <AjustesEquipo crearPin={() => setHoja("pin")} />}
      {pantalla === "perfil" && <Perfil cobradorId={cobradorId} empresaId={empresaId} email={email} navigate={navigate} />}

      {cobro && (cobro.creditos?.filter((c) => c.saldo > 0).length ?? 0) > 1 ? (
        <HojaCobroVarios creditos={cobro.creditos!} cajas={cajas} cerrar={() => setCobro(null)} masOpciones={(p) => abrirCompleto(p)} comprobante={comprobante} />
      ) : cobro && <HojaCobro parada={cobro.creditos?.find((c) => c.saldo > 0) ?? cobro} cajas={cajas} cerrar={() => setCobro(null)} masOpciones={(abono) => abrirCompleto(cobro.creditos?.find((c) => c.saldo > 0) ?? cobro, abono)} comprobante={comprobante} />}
      {hoja === "cola" && <HojaCola cerrar={() => setHoja(null)} />}
      {hoja === "pin" && <HojaPin cerrar={() => setHoja(null)} />}
      {visita && <HojaVisita parada={visita} cerrar={() => setVisita(null)} />}
      {renovar && <HojaRenovar parada={renovar} cerrar={() => setRenovar(null)} />}
      {ver && <PrestamoQuickDrawer open onOpenChange={(o) => !o && setVer(null)} prestamoId={ver} />}
      {completo && (
        <PagoModal open onOpenChange={(o) => !o && setCompleto(null)} prestamoId={completo.parada.id} cuotasPendientes={completo.cuotas}
          cajas={cajas} rutaId={completo.parada.rutaId} cobradorId={completo.parada.cobradorId} montoInicial={completo.abono ?? montoSugerido(completo.parada, hoy)} excedenteInicial={completo.abono ? "menos_cuotas" : undefined} />
      )}

      <nav aria-label="Cobranza" className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-background safe-area-bottom">
        <div className="mx-auto grid max-w-lg grid-cols-4">
          {MENU.map(({ id, texto, icono: Icono }) => (
            <button key={id} type="button" aria-current={pantalla === id ? "page" : undefined} onClick={() => ir(id)}
              className={cn("flex min-h-[60px] flex-col items-center justify-center gap-1 text-[11px] font-semibold", pantalla === id ? "text-primary" : "text-muted-foreground")}>
              <Icono className="h-6 w-6" />{texto}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function Perfil({ cobradorId, empresaId, email, navigate }: { cobradorId: string | null; empresaId: string; email?: string; navigate: (p: string) => void }) {
  const { data, isLoading } = usePerfilCobrador(cobradorId, empresaId, !!cobradorId);
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [cambiando, setCambiando] = useState(false);
  return <TabPerfil loadingPerfil={isLoading} perfil={data} userEmail={email} newPassword={nueva} setNewPassword={setNueva} confirmPassword={repetida}
    setConfirmPassword={setRepetida} changingPw={cambiando} setChangingPw={setCambiando} navigate={navigate} />;
}
