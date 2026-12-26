import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, X } from "lucide-react";
import { RiesgoClienteCard } from "@/components/RiesgoClienteCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/hooks/usePermisos";
import { CobrarCliente } from "@/pages/cobrador-view/movil/CobrarCliente";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { de100, evaluar, pedirRiesgo } from "@/lib/riesgo";
import { comoSubir, estiloNivel, filasPuntos, nivelDe, NIVELES, plural, razones, veredicto, type DetalleScore, type EstadoCuota, type Razon } from "@/lib/scoring";
import { $$, cn, errorMessage, fmtDate } from "@/lib/utils";
import { useEmpresaStore } from "@/stores/empresaStore";

const RESPUESTA = {
  si: { palabra: "Sí", fondo: "bg-success/10", tinta: "bg-success text-white" },
  condicion: { palabra: "Con condición", fondo: "bg-warning/10", tinta: "bg-warning text-black" },
  no: { palabra: "No", fondo: "bg-destructive/10", tinta: "bg-destructive text-white" },
};
const CUOTA: Record<EstadoCuota, { nombre: string; color: string }> = {
  a_tiempo: { nombre: "A tiempo", color: "bg-success" },
  tarde: { nombre: "Tarde", color: "bg-warning" },
  vencida: { nombre: "Vencida", color: "bg-destructive" },
  por_pagar: { nombre: "Por pagar", color: "border-2 border-muted-foreground/50" },
};
const puntos = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function Razones({ titulo, lista, bien, vacio }: { titulo: string; lista: Razon[]; bien: boolean; vacio: string }) {
  const Icono = bien ? Check : X;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">{titulo}</CardTitle></CardHeader>
      <CardContent>
        {lista.length === 0 ? <p className="text-[13px] text-muted-foreground">{vacio}</p> : (
          <ul className="space-y-2.5">
            {lista.map((z) => (
              <li key={z.texto} className="flex items-start gap-2.5 text-[13px]">
                <Icono aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", bien ? "text-success" : "text-destructive")} strokeWidth={3} />
                <span className="min-w-0 flex-1">{z.texto}</span>
                {z.dato && <span className="kpi-num shrink-0 font-semibold tabular-nums">{z.dato}</span>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export default function ScoringClientePage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const puedePrestar = useCan("prestamos", "agregar");
  const puedeCobrar = useCan("cobranza", "ver");
  const puedeFicha = useCan("clientes", "ver");
  const puedeCreditos = useCan("prestamos", "ver");
  const [cobrar, setCobrar] = useState(false);
  const hoy = hoyNegocio();
  const { data: d, isLoading, error, refetch } = useQuery({
    queryKey: ["scoring", "cliente", empresaId, id, hoy], enabled: !!id, staleTime: 60_000,
    queryFn: () => pedirRiesgo<DetalleScore>("scoring_cliente", { p_cliente: id, p_hoy: hoy }),
  });
  // Si se abrió desde el listado, regresa a él con su búsqueda y filtros.
  const volver = () => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate("/scoring"));
  const atras = <Button variant="ghost" size="icon" className="-ml-2 shrink-0" aria-label="Volver" onClick={volver}><ArrowLeft className="h-5 w-5" /></Button>;

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-56" /><Skeleton className="h-44 w-full rounded-2xl" /><div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-52" /><Skeleton className="h-52" /></div></div>;
  if (error || !d) return (
    <div>{atras}<div className="py-16 text-center"><p className="text-sm font-semibold">{errorMessage(error) || "No se pudo abrir la calificación"}</p><Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>Reintentar</Button></div></div>
  );

  const { cliente: c, riesgo: r } = d;
  const v = veredicto(d);
  const estilo = RESPUESTA[v.respuesta];
  const nivel = estiloNivel(c.nivel);
  const { favor, contra } = razones(d);
  const filas = filasPuntos(d);
  const suma = filas.reduce((s, f) => s + f.puntos, 0);
  const subir = comoSubir(d);
  const prob = evaluar(r, { monto: 0, semanas: v.semanas, interes: 0 }).prob;
  const debe = r.abiertos > 0;
  const si = <Razones key="si" titulo="Por qué sí" lista={favor} bien vacio="Todavía no hay nada a su favor." />;
  const no = <Razones key="no" titulo="Por qué no" lista={contra} bien={false} vacio="No hay nada en su contra." />;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1">
        {atras}
        <div className="min-w-0"><h1 className="truncate text-xl font-bold md:text-2xl">{c.nombre_completo}</h1><p className="text-xs text-muted-foreground">{c.id_cliente}{c.saldoActual > 0 ? ` · debe ${$$(c.saldoActual)}` : " · no debe nada"}</p></div>
      </div>

      <section className={cn("grid gap-5 rounded-2xl p-5 md:grid-cols-[1fr_auto] md:items-center md:gap-10 md:p-6", estilo.fondo)}>
        <div>
          <p className="text-[13px] text-muted-foreground">¿Prestarle?</p>
          <span className={cn("mt-1 inline-block rounded-md px-2.5 py-0.5 text-sm font-bold", estilo.tinta)}>{estilo.palabra}</span>
          <h2 className="mt-2 text-xl font-bold leading-tight md:text-2xl">{v.titulo}</h2>
          <p className="mt-1 max-w-prose text-sm">{v.detalle}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {puedePrestar && v.respuesta !== "no" && <Button onClick={() => navigate(`/prestamos/nuevo?clienteId=${id}${v.monto ? `&monto=${v.monto}` : ""}`)}>Prestarle{v.monto ? ` ${$$(v.monto)}` : ""}</Button>}
            {puedeCobrar && debe && <Button variant={v.respuesta === "no" ? "default" : "outline"} onClick={() => setCobrar(true)}>Cobrar</Button>}
            {puedeFicha && <Button variant="outline" onClick={() => navigate(`/clientes/${id}`)}>Ver su ficha</Button>}
          </div>
        </div>
        <div className="md:w-72">
          <p className="flex items-baseline gap-2"><span className="kpi-num text-5xl font-bold tabular-nums">{c.score < 0 ? "–" : c.score}</span><span className="text-sm">{c.score < 0 ? "Aún sin calificación" : <>de 100 · <b className={nivel.texto}>{c.nivel}</b></>}</span></p>
          <div aria-hidden className="relative mt-3 flex h-2 gap-0.5">
            {NIVELES.map((n) => <span key={n.nivel} className={cn("rounded-full", n.nivel === c.nivel ? n.barra : "bg-foreground/15")} style={{ flexGrow: n.hasta - n.desde + 1 }} />)}
            {c.score >= 0 && <span className="absolute -top-1 h-4 w-1 -translate-x-1/2 rounded-full bg-foreground" style={{ left: `${c.score}%` }} />}
          </div>
          <p className="mt-3 text-[13px]">{r.vencido > 0 && r.atraso > 30 ? <b>Ya pasó de 30 días de atraso.</b> : <><b className="kpi-num tabular-nums">{de100(prob)} de cada 100</b> clientes así se atrasarían más de 30 días a {plural(v.semanas, "semana", "semanas")}. Tu límite es {de100(r.empresa.limite)}.</>}</p>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        {v.respuesta === "no" ? [no, si] : [si, no]}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr] lg:items-start">
        <div className="min-w-0 space-y-4">
          {filas.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">De dónde salen sus {c.score} puntos</CardTitle></CardHeader>
              <CardContent>
                <ul className="divide-y divide-border/60">
                  {filas.map((f) => (
                    <li key={f.parte} className="py-2.5">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[13px] font-semibold">{f.titulo}</span>
                        <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground"><b className={cn("kpi-num", f.puntos < 0 ? "text-destructive" : "text-foreground")}>{f.tope > 0 && f.puntos > 0 && "+"}{puntos(f.puntos)}</b>{f.tope > 0 ? ` de ${f.tope}` : ""}</span>
                      </div>
                      {(f.tope > 0 || f.puntos < 0) && <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", f.tope > 0 ? "bg-success" : "bg-destructive")} style={{ width: `${(f.puntos / f.tope) * 100}%` }} /></div>}
                      <p className="mt-1 text-xs text-muted-foreground">{f.porque}</p>
                    </li>
                  ))}
                </ul>
                <p className="flex justify-between border-t pt-3 text-sm font-bold"><span>Calificación</span><span className="kpi-num tabular-nums">{c.score} de 100</span></p>
                {suma < 0 && <p className="mt-1 text-xs text-muted-foreground">La suma da {puntos(Math.round(suma * 10) / 10)}, pero la calificación no baja de 0.</p>}
              </CardContent>
            </Card>
          )}

          {d.creditos.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Cómo pagó cada crédito</CardTitle></CardHeader>
              <CardContent>
                <ul className="divide-y divide-border/60">
                  {d.creditos.map((x) => {
                    const fila = (
                      <>
                        <span className="min-w-0"><span className="block text-sm font-semibold">{$$(x.monto)} <span className="font-normal text-muted-foreground">en {plural(x.cuotas, "cuota", "cuotas")}</span></span>
                          <span className="block text-xs text-muted-foreground">{x.folio} · {fmtDate(x.fecha)} · {x.estado}</span></span>
                        <span className="shrink-0 text-xs sm:text-right"><span className="block">{x.aTiempo + x.tarde + x.vencidas === 0 ? "Sin cuotas vencidas aún" : <>{x.aTiempo} a tiempo · {x.tarde} tarde{x.vencidas > 0 && <b className="text-destructive"> · {plural(x.vencidas, "vencida", "vencidas")}</b>}</>}</span>
                          <span className="block text-muted-foreground">{x.saldo > 0 ? `Debe ${$$(x.saldo)}` : "No debe"}{x.peor > 0 ? ` · peor atraso ${plural(x.peor, "día", "días")}` : ""}</span></span>
                      </>
                    );
                    return <li key={x.id}>{puedeCreditos ? <Link to={`/prestamos/${x.id}`} className="flex flex-col gap-1 py-2.5 hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between sm:gap-3">{fila}</Link> : <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">{fila}</div>}</li>;
                  })}
                </ul>
              </CardContent>
            </Card>
          )}

          {d.cuotas.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Sus últimas cuotas</CardTitle></CardHeader>
              <CardContent>
                <ul className="flex flex-wrap gap-1.5">
                  {d.cuotas.map((q) => {
                    const t = `${q.folio ?? "Crédito"}, cuota ${q.cuota}. Vencía el ${fmtDate(q.vence)}. ${CUOTA[q.estado].nombre}${q.dias > 0 ? `, ${plural(q.dias, "día", "días")} de atraso` : ""}`;
                    return <li key={`${q.folio}-${q.cuota}-${q.vence}`} title={t} className={cn("h-5 w-5 rounded", CUOTA[q.estado].color)}><span className="sr-only">{t}</span></li>;
                  })}
                </ul>
                <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  {(Object.keys(CUOTA) as EstadoCuota[]).filter((k) => d.cuotas.some((q) => q.estado === k)).map((k) => (
                    <span key={k} className="flex items-center gap-1.5"><span aria-hidden className={cn("h-2.5 w-2.5 rounded-sm", CUOTA[k].color)} />{CUOTA[k].nombre} {d.cuotas.filter((q) => q.estado === k).length}</span>
                  ))}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">De la más vieja a la más reciente.</p>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          {subir.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Cómo puede subir</CardTitle></CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {subir.map((x) => (
                    <li key={x.texto} className="flex items-center justify-between gap-3 text-[13px]"><span>{x.texto}</span>
                      <span className="shrink-0 text-right"><b className="kpi-num text-base tabular-nums">{x.puntos}</b> <span className={cn("block text-xs font-semibold", estiloNivel(nivelDe(x.puntos)).texto)}>{nivelDe(x.puntos)}</span></span></li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          {v.respuesta !== "no" && <RiesgoClienteCard clienteId={id} probar={r} />}
        </div>
      </div>
      {cobrar && <CobrarCliente clienteId={id} nombre={c.nombre_completo} cerrar={() => { setCobrar(false); refetch(); }} />}
    </div>
  );
}
