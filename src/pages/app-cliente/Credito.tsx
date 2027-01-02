import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, Download, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { capitalDe, cliApp, cuando, deInteres, porPagar, primerNombre, SesionVencida, tocan } from "@/lib/appCliente";
import { guardarPdf } from "@/lib/archivos";
import { cn, fmtDate, setCurrencySymbol } from "@/lib/utils";
import { Arriba, Cabeza, GRIS, Hoja, Menu, useApp } from "./piezas";

type N = number | null;
interface Documento {
  texto?: string; campos?: Record<string, boolean>;
  empresa: string; logo: string | null; cliente: { nombre: string; dni: string | null; direccion: string | null; telefono: string | null };
  prestamo: { folio: string | null; modalidad: string; monto: N; total: N; cuotas: number; frecuencia: string; tasa: N; cuota: N; redondeada: N; gastos: N; tipo_mora: string | null; valor_mora: N; estado: string; registro: string | null; primer_pago: string | null };
  cuotas: { num_cuota: number; es_capital?: boolean; capital: number; interes: number; capital_interes: number; fecha_vencimiento: string; dias_atraso: number; mora: number; saldo_total: number; status: string; fecha_pagada: string | null; capital_pagado: number; interes_pagado: number; mora_pagada: number }[];
  pagos: { created_at: string; monto_recibido: number; aplicado_mora: number; aplicado_interes: number; aplicado_capital: number; metodo_pago: string; cajaNombre: string }[];
}

export function Credito() {
  const { d, token, base, $, vencida } = useApp();
  const [q, setQ] = useSearchParams();
  const p = d.prestamos.find((x) => x.id === q.get("p")) ?? d.prestamos[0];
  const [elegida, setElegida] = useState<number | null>(null);
  const [bajando, setBajando] = useState<string | null>(null);

  const recibos = d.pagos.length > 0 && (
    <section>
      <h2 className="mx-1 mb-2 mt-3 text-lg font-bold">Tus recibos</h2>
      <ul className="rounded-3xl bg-white px-[18px]">
        {d.pagos.map((g) => (
          <li key={g.codigo} className="border-b border-[#E9E9ED] last:border-0">
            <Link to={`${base}/recibo/${g.codigo}`} className="flex min-h-[64px] items-center gap-3 py-2">
              <span className="flex-1"><span className="block text-base font-bold tabular-nums">{$(g.monto)}</span><span className={cn("block text-sm", GRIS)}>{fmtDate(g.fecha, "d 'de' MMMM")} · {g.metodo}</span></span><ChevronRight className={cn("h-5 w-5", GRIS)} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
  if (!p) return <Hoja><Cabeza><Arriba titulo="Tus préstamos" /><p className="px-[22px] pb-1 text-[34px] font-bold leading-tight tracking-tight">No tienes préstamos por pagar</p></Cabeza><div className="px-4 pt-2">{recibos}</div><Menu en="prestamos" /></Hoja>;

  const interes = deInteres(p), cuotas = p.cuotas.filter((x) => !x.cap), siguiente = porPagar(p)[0], c = cuotas.find((x) => x.n === elegida) ?? siguiente ?? cuotas.at(-1)!;
  const capital = capitalDe(p), parte = Math.round((interes ? 1 - capital / p.monto : p.pagado / Math.max(1, p.pagado + p.saldo)) * 100);
  const toca = tocan(p, d.hoy).some((x) => x.n === c.n);
  const documento = async (cual: "contrato" | "estado") => {
    setBajando(cual);
    try {
      const x = await cliApp<Documento>(token, "documento", { prestamo: p.id });
      const pdf = await import("@/lib/pdfDocuments");
      setCurrencySymbol(d.empresa.simbolo);
      const n = (v: N) => Number(v ?? 0), t = x.prestamo;
      const datos = {
        id: p.id, clienteNombre: x.cliente.nombre, clienteDni: x.cliente.dni ?? "", clienteDireccion: x.cliente.direccion ?? "", clienteTelefono: x.cliente.telefono ?? "", empresa: x.empresa, empresaNombre: x.empresa, logoUrl: x.logo,
        modalidad: t.modalidad, montoSolicitado: n(t.monto), montoTotalPagar: n(t.total), numCuotas: t.cuotas, frecuencia: t.frecuencia, tasaInteres: n(t.tasa), cuotaCalculada: n(t.cuota), cuotaRedondeada: n(t.redondeada), gastosLegales: n(t.gastos),
        tipoMora: t.tipo_mora ?? "porcentaje", valorMora: n(t.valor_mora), estado: t.estado, fechaRegistro: fmtDate(t.registro), fechaPrimerPago: fmtDate(t.primer_pago), caja: "—", ruta: "—", notas: "",
      };
      const doc = cual === "contrato" ? await pdf.generarContrato(datos, x.cuotas, x.texto ? { texto: x.texto, campos: x.campos ?? {} } : undefined) : await pdf.generarEstadoCuenta(datos, x.cuotas, x.pagos);
      await guardarPdf(doc, `${cual === "contrato" ? "contrato" : "estado-de-cuenta"}-${t.folio ?? "prestamo"}.pdf`);
    } catch (e) {
      if (e instanceof SesionVencida) vencida();
      else toast.error("No se pudo abrir el documento. Intenta de nuevo.");
    } finally { setBajando(null); }
  };

  return (
    <Hoja>
      <Cabeza>
        <Arriba titulo={`Préstamo de ${$(p.monto)}`} />
        {d.prestamos.length > 1 && (
          <div className="mb-4 flex gap-2 overflow-x-auto px-[18px]" role="group" aria-label="Elige el préstamo">
            {d.prestamos.map((x) => <button key={x.id} type="button" aria-pressed={x.id === p.id} onClick={() => { setElegida(null); setQ({ p: x.id }, { replace: true }); }} className={cn("h-11 shrink-0 rounded-2xl px-4 text-[15px] font-bold", x.id === p.id ? "bg-white text-[#161619]" : "bg-[#26262B]")}>{$(x.monto)}{x.nombre && ` · ${primerNombre(x.nombre)}`}</button>)}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 px-[22px]">
          <div><p className="text-[15px] text-[#B4B5BD]">{interes ? "Para liquidar hoy" : "Te faltan"}</p><p className={cn("mt-1 font-bold leading-none tracking-[-0.04em] tabular-nums", $(p.saldo).length > 7 ? "text-[36px]" : "text-[48px]")}>{$(p.saldo)}</p><p className="mt-2.5 text-[15px] text-[#B4B5BD]">{interes ? `Debes ${$(capital)} de capital` : `Ya pagaste ${$(p.pagado)}`}</p></div>
          <svg role="img" aria-label={`${parte} por ciento pagado`} width="112" height="112" viewBox="0 0 112 112" className="shrink-0">
            <circle cx="56" cy="56" r="46" fill="none" stroke="#26262B" strokeWidth="13" />
            {parte > 0 && <circle cx="56" cy="56" r="46" fill="none" stroke="#4ADE80" strokeWidth="13" strokeLinecap="round" strokeDasharray={`${(parte / 100) * 289} 289`} transform="rotate(-90 56 56)" />}
            <text x="56" y="64" textAnchor="middle" fill="#fff" fontSize="24" fontWeight="700">{parte}%</text>
          </svg>
        </div>
      </Cabeza>
      <div className="flex flex-col gap-3.5 px-4 pt-[18px]">
        <div className="grid grid-cols-4 gap-2">
          {cuotas.map((x) => {
            const pagada = x.debe <= 0.009, tarde = !pagada && x.fecha < d.hoy, sigue = x.n === siguiente?.n;
            return (
              <button key={x.n} type="button" aria-pressed={x.n === c.n} aria-label={`Pago ${x.n}, ${fmtDate(x.fecha, "d 'de' MMMM")}, ${pagada ? "pagado" : tarde ? "atrasado" : "por pagar"}`} onClick={() => setElegida(x.n)}
                className={cn("flex h-[74px] flex-col items-center justify-center gap-1 rounded-[18px] border-[3px]", x.n === c.n ? "border-[#161619]" : "border-transparent",
                  pagada ? "bg-[#15803D] text-white" : tarde ? "bg-[#FEF0C7] text-[#8A4B00]" : sigue ? "bg-[var(--cs)] text-[var(--c)]" : "bg-white text-[#5F6169]")}>
                <span className="text-xl font-bold leading-none">{x.n}</span><span className="text-[13px] font-medium leading-none">{fmtDate(x.fecha, "d MMM").replace(".", "")}</span>
              </button>
            );
          })}
        </div>
        <section aria-live="polite" className="flex min-h-[86px] items-center gap-3 rounded-3xl bg-white p-[18px]">
          <p className="flex-1"><span className="block text-[17px] font-bold">{c.debe <= 0.009 ? `${$(c.monto)} pagados` : c.luego ? `${$(c.debe)} del siguiente periodo` : `${$(c.debe)} por pagar`}</span>
            <span className={cn("mt-0.5 block text-sm leading-snug", GRIS)}>{interes ? "Interés" : "Pago"} {c.n}, {c.debe <= 0.009 ? "era para" : c.fecha < d.hoy ? "venció" : "vence"} {cuando(c.fecha, d.hoy)}{c.recargo > 0 && `. Incluye ${$(c.recargo)} de recargo`}</span></p>
          {toca && !p.oficina && <Link to={`${base}/pagar?p=${p.id}`} className="flex h-[46px] items-center rounded-[14px] bg-[var(--c)] px-4 text-[15px] font-bold text-white">Pagar</Link>}
        </section>
        {interes && !p.oficina && (
          <section className="rounded-3xl bg-white p-[18px]">
            <p className="text-[17px] font-bold">Abona a capital cuando puedas</p>
            <p className={cn("mt-0.5 text-sm leading-snug", GRIS)}>Todo lo que pagues después del interés baja lo que debes y también tu siguiente interés.</p>
            <Link to={`${base}/pagar?p=${p.id}&otra=1`} className="mt-3 flex h-[50px] items-center justify-center rounded-[14px] bg-[#161619] text-[15px] font-bold text-white">Abonar</Link>
          </section>
        )}
        <div className="flex gap-2.5">
          {([["contrato", "Contrato", FileText], ["estado", "Estado de cuenta", Download]] as const).map(([k, t, Icono]) => (
            <button key={k} type="button" disabled={!!bajando} onClick={() => void documento(k)} className="flex min-h-[54px] flex-1 items-center justify-center gap-2 rounded-[18px] bg-white px-2 text-[15px] font-bold">{bajando === k ? <Loader2 className="h-5 w-5 animate-spin" /> : <Icono className="h-5 w-5 shrink-0" />}{t}</button>
          ))}
        </div>
        {recibos}
      </div>
      <Menu en="prestamos" />
    </Hoja>
  );
}
