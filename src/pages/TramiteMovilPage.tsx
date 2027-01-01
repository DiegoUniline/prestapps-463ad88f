import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { Camera, Check, CheckCircle2, ChevronDown, ChevronLeft, Clock, CreditCard, Download, FileSignature, Home, Image as Galeria, Loader2, MapPin, PenLine, RotateCcw, ScanFace, ShieldCheck, Store, Sun, type LucideIcon } from "lucide-react";
import { FirmaDedo } from "@/components/FirmaDedo";
import { Logo } from "@/components/shared/Logo";
import { aBase64, comprimirImagen } from "@/lib/imagen";
import { firmaCompleta, FOTOS, tramite, TramiteError, type TipoFoto } from "@/lib/tramite";
import { cn } from "@/lib/utils";

interface Inicio { estado: string; empresa?: string; logo?: string | null; nombre?: string; fotos?: number; firma?: boolean }
interface Doc { empresa: { nombre: string }; folio: string | null; condiciones: [string, string][]; texto: string; pagare: string | null; cuotas: (string | number)[][] }
interface Abierto { estado: string; pasos: { tipo: TipoFoto; obligatorio: boolean }[]; hechas: TipoFoto[]; documento: Doc | null; firmado: boolean; codigo: string | null }

const ICONO: Record<TipoFoto, LucideIcon> = { ine_frente: CreditCard, ine_reverso: CreditCard, selfie: ScanFace, domicilio: Home, fachada: Store };
const CERRADO: Record<string, [string, string]> = {
  vencido: ["Este enlace ya venció", "Por seguridad dura poco tiempo. Pide uno nuevo a la empresa."],
  cancelado: ["Este enlace ya no sirve", "La empresa lo canceló o te mandó uno más nuevo."],
  otro: ["Ya se abrió en otro celular", "El enlace funciona en un solo equipo. Sigue en el primero o pide uno nuevo."],
  no: ["No encontramos este enlace", "Revisa que esté completo o pide uno nuevo."],
};
const BTN = "flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-[17px] font-bold transition active:scale-[0.99] disabled:opacity-50";
const ROSA = cn(BTN, "bg-[#D90D45] text-white");
const GRIS = cn(BTN, "bg-[#F4F4F6] text-[#161619]");

/** Identifica a este celular: el enlace queda amarrado al primero que lo abre. */
function sesionDe(token: string) {
  const k = `tramite:${token.slice(0, 12)}`;
  let s: string | null = null;
  try { s = localStorage.getItem(k); } catch { /* navegación privada */ }
  if (!s) {
    s = crypto.randomUUID() + crypto.randomUUID();
    try { localStorage.setItem(k, s); } catch { /* dura mientras no cierre la página */ }
  }
  return s;
}

/** Brillo promedio de 0 a 255, para avisar si la foto salió muy oscura. */
async function brillo(b: Blob) {
  const m = await createImageBitmap(b, { resizeWidth: 40, resizeHeight: 40 }), c = document.createElement("canvas");
  c.width = c.height = 40;
  const x = c.getContext("2d")!;
  x.drawImage(m, 0, 0);
  const d = x.getImageData(0, 0, 40, 40).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
  return s / 1600;
}

const ubicacion = () => new Promise<{ lat: number; lng: number; precision: number } | null>((r) => {
  if (!navigator.geolocation) return r(null);
  // Si la persona deja el permiso sin contestar, el navegador no avisa: no se espera para siempre.
  const fin = setTimeout(() => r(null), 20000);
  const listo = (v: { lat: number; lng: number; precision: number } | null) => { clearTimeout(fin); r(v); };
  navigator.geolocation.getCurrentPosition((p) => listo({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy }), () => listo(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
});

export default function TramiteMovilPage() {
  const { token = "" } = useParams();
  const sesion = useMemo(() => sesionDe(token), [token]);
  const [ini, setIni] = useState<Inicio | null>(null);
  const [t, setT] = useState<Abierto | null>(null);
  const [paso, setPaso] = useState(0);
  const [hechas, setHechas] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [fin, setFin] = useState<{ codigo: string | null } | null>(null);

  const pedir = <T,>(action: string, extra: Record<string, unknown> = {}) => tramite<T>({ action, token, sesion, ...extra });
  const con = async (f: () => Promise<void>) => {
    setOcupado(true);
    setError("");
    try { await f(); } catch (e) {
      setError(e instanceof Error ? e.message : "Algo salió mal. Intenta de nuevo.");
      if (e instanceof TramiteError && /enlace/.test(e.message)) await cargar();
    } finally { setOcupado(false); }
  };
  const cargar = async () => {
    const i = await pedir<Inicio>("ver");
    setIni(i);
    if (CERRADO[i.estado]) setT(null);
    return i;
  };
  const abrir = async () => {
    const a = await pedir<Abierto>("abrir");
    const h = new Set<string>(a.hechas);
    setT(a);
    setHechas(h);
    const falta = a.pasos.findIndex((p) => !h.has(p.tipo));
    setPaso(falta < 0 ? a.pasos.length : falta);
    if (a.estado === "terminado") setFin({ codigo: a.codigo });
  };
  useEffect(() => {
    // Si recarga la página a medias, sigue donde iba.
    con(async () => { const i = await cargar(); if (i.estado === "abierto") await abrir(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useEffect(() => { window.scrollTo(0, 0); }, [paso, fin]);

  const terminar = (firma: unknown) => con(async () => setFin(await pedir<{ codigo: string | null }>("terminar", { firma })));
  const total = t ? t.pasos.length + (t.documento ? 2 : 0) : 0;
  const avanzar = () => {
    const sig = paso + 1;
    if (t && sig >= t.pasos.length && !t.documento) { setPaso(t.pasos.length); void terminar(null); } else setPaso(sig);
  };

  let cuerpo: ReactNode;
  if (!ini) cuerpo = error
    ? <Aviso Icono={Clock} titulo="No se pudo abrir" texto={error}><button type="button" className={ROSA} onClick={() => con(async () => { const i = await cargar(); if (i.estado === "abierto") await abrir(); })}>Intentar otra vez</button></Aviso>
    : <div className="flex flex-1 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-[#6B7280]" /></div>;
  else if (fin || ini.estado === "terminado") cuerpo = <Listo codigo={fin?.codigo ?? null} nombre={ini.nombre ?? ""} empresa={ini.empresa ?? ""} firmado={!!ini.firma} />;
  else if (CERRADO[ini.estado]) cuerpo = <Aviso Icono={Clock} titulo={CERRADO[ini.estado][0]} texto={CERRADO[ini.estado][1]} />;
  else if (!t) cuerpo = <Bienvenida ini={ini} ocupado={ocupado} error={error} onSeguir={() => con(abrir)} />;
  else if (paso < t.pasos.length) cuerpo = (
    <Foto key={t.pasos[paso].tipo} paso={t.pasos[paso]} lista={hechas.has(t.pasos[paso].tipo)} error={error} ocupado={ocupado} onSeguir={avanzar} limpiar={() => setError("")}
      onSubir={(b) => con(async () => { await pedir("foto", { tipo: t.pasos[paso].tipo, foto: await aBase64(b) }); setHechas((h) => new Set(h).add(t.pasos[paso].tipo)); avanzar(); })} />
  );
  else if (!t.documento) cuerpo = error
    ? <Aviso Icono={Clock} titulo="Falta un paso" texto={error}><button type="button" className={ROSA} disabled={ocupado} onClick={() => terminar(null)}>Intentar otra vez</button></Aviso>
    : <div className="flex flex-1 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-[#6B7280]" /></div>;
  else if (paso === t.pasos.length) cuerpo = <Leer doc={t.documento} onSeguir={() => { setError(""); setPaso(paso + 1); }} />;
  else cuerpo = <Firmar doc={t.documento} ocupado={ocupado} error={error} onFirmar={terminar} />;

  return (
    <main className="flex min-h-[100dvh] flex-col bg-white text-[#161619] [color-scheme:light]">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col pb-[max(20px,env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)]">
        {t && !fin && ini && !CERRADO[ini.estado] && (
          <header className="sticky top-0 z-10 bg-white px-5 pb-3 pt-4">
            <div className="flex h-8 items-center gap-2">
              {paso > 0 && <button type="button" aria-label="Paso anterior" disabled={ocupado} onClick={() => { setError(""); setPaso(paso - 1); }} className="-ml-2 flex h-11 w-9 items-center justify-center"><ChevronLeft className="h-6 w-6" /></button>}
              <p className="min-w-0 flex-1 truncate text-sm font-semibold">{ini.empresa}</p>
              <p className="text-sm tabular-nums text-[#6B7280]">{Math.min(paso + 1, total)} de {total}</p>
            </div>
            <div className="mt-2 flex gap-1" aria-hidden>{Array.from({ length: total }, (_, i) => <span key={i} className={cn("h-1.5 flex-1 rounded-full transition-colors", i < paso ? "bg-[#15803D]" : i === paso ? "bg-[#ED1450]" : "bg-[#E9E9ED]")} />)}</div>
          </header>
        )}
        {cuerpo}
      </div>
    </main>
  );
}

const Falla = ({ children }: { children: string }) => (children ? <p role="alert" className="rounded-xl bg-[#FEF2F2] px-4 py-3 text-[15px] font-medium text-[#B91C1C]">{children}</p> : null);

function Aviso({ Icono, titulo, texto, children }: { Icono: LucideIcon; titulo: string; texto: string; children?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#FFF6DB]"><Icono className="h-8 w-8 text-[#8A6100]" /></span>
      <h1 className="text-2xl font-bold">{titulo}</h1>
      <p className="text-base text-[#52525B]">{texto}</p>
      {children && <div className="mt-4 w-full">{children}</div>}
    </div>
  );
}

function Bienvenida({ ini, ocupado, error, onSeguir }: { ini: Inicio; ocupado: boolean; error: string; onSeguir: () => void }) {
  const puntos: [LucideIcon, string, string][] = [];
  if (ini.fotos) puntos.push([Camera, ini.fotos === 1 ? "Una foto" : `${ini.fotos} fotos`, "Te decimos cuál y cómo tomarla"]);
  if (ini.firma) puntos.push([FileSignature, "Tu contrato", "Lo lees completo antes de aceptar"], [PenLine, "Tu firma", "Con el dedo, aquí en la pantalla"]);
  return (
    <div className="flex flex-1 flex-col">
      <div className="rounded-b-[32px] bg-[#161619] px-6 pb-9 pt-10 text-white">
        <div className="flex items-center gap-3">
          {ini.logo ? <img src={ini.logo} alt="" className="h-11 w-11 rounded-xl bg-white object-contain" /> : <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#ED1450] text-lg font-bold">{ini.empresa?.[0]}</span>}
          <p className="text-base font-semibold">{ini.empresa}</p>
        </div>
        <h1 className="mt-7 text-[32px] font-bold leading-[1.1] tracking-tight">Hola, {ini.nombre}.<br />Termina tu trámite aquí</h1>
        <p className="mt-3 text-base text-white/75">Toma unos 3 minutos y no necesitas contraseña.</p>
      </div>
      <ul className="flex-1 space-y-5 px-6 py-8">
        {puntos.map(([I, a, b]) => (
          <li key={a} className="flex items-center gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FDE8EE]"><I className="h-6 w-6 text-[#D90D45]" /></span>
            <span><span className="block text-[17px] font-bold">{a}</span><span className="block text-[15px] text-[#52525B]">{b}</span></span>
          </li>
        ))}
      </ul>
      <div className="space-y-3 px-5">
        <Falla>{error}</Falla>
        <button type="button" className={ROSA} disabled={ocupado} onClick={onSeguir}>{ocupado ? <Loader2 className="h-5 w-5 animate-spin" /> : "Comenzar"}</button>
        <p className="flex items-start gap-2 px-1 text-[13px] text-[#6B7280]"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />Solo {ini.empresa} verá tus fotos. Este enlace sirve únicamente en este celular.</p>
      </div>
    </div>
  );
}

function Foto({ paso, lista, error, ocupado, onSubir, onSeguir, limpiar }: { paso: { tipo: TipoFoto; obligatorio: boolean }; lista: boolean; error: string; ocupado: boolean; onSubir: (b: Blob) => void; onSeguir: () => void; limpiar: () => void }) {
  const f = FOTOS.find((x) => x.tipo === paso.tipo)!, Icono = ICONO[paso.tipo];
  const camara = useRef<HTMLInputElement>(null), galeria = useRef<HTMLInputElement>(null);
  const [foto, setFoto] = useState<{ blob: Blob; url: string; oscura: boolean } | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [mala, setMala] = useState("");
  useEffect(() => () => { if (foto) URL.revokeObjectURL(foto.url); }, [foto]);
  const elegir = async (file?: File) => {
    if (!file) return;
    limpiar();
    setMala("");
    setLeyendo(true);
    try {
      const blob = await comprimirImagen(file, 1800, 0.72);
      setFoto({ blob, url: URL.createObjectURL(blob), oscura: (await brillo(blob)) < 55 });
    } catch { setMala("No se pudo leer esa foto. Toma otra."); } finally { setLeyendo(false); }
  };
  const entrada = (ref: typeof camara, capture?: "user" | "environment") => (
    <input ref={ref} type="file" accept="image/*" capture={capture} className="hidden" aria-label={capture ? "Tomar foto" : "Elegir foto"} onChange={(e) => { void elegir(e.target.files?.[0]); e.target.value = ""; }} />
  );
  return (
    <div className="flex flex-1 flex-col px-5">
      <h1 className="mt-3 text-[28px] font-bold leading-tight tracking-tight">{foto ? "¿Se ve bien?" : f.titulo}</h1>
      <p className="mt-1.5 text-base text-[#52525B]">{foto ? "Revisa que esté completa y que se lea." : f.ayuda}</p>
      <div className="flex flex-1 items-center py-6">
        {foto ? <img src={foto.url} alt={f.nombre} className="max-h-[50dvh] w-full rounded-3xl bg-[#F4F4F6] object-contain" /> : (
          <div className={cn("relative mx-auto flex items-center justify-center bg-[#F4F4F6]", paso.tipo === "selfie" ? "aspect-[3/4] w-56 rounded-[50%]" : paso.tipo === "domicilio" ? "aspect-[3/4] w-60 rounded-3xl" : "aspect-[1.58] w-full rounded-3xl")}>
            {paso.tipo !== "selfie" && ["left-3 top-3 border-l-4 border-t-4 rounded-tl-2xl", "right-3 top-3 border-r-4 border-t-4 rounded-tr-2xl", "left-3 bottom-3 border-l-4 border-b-4 rounded-bl-2xl", "right-3 bottom-3 border-r-4 border-b-4 rounded-br-2xl"].map((c) => <span key={c} className={cn("absolute h-9 w-9 border-[#ED1450]", c)} />)}
            {paso.tipo === "selfie" && <span className="absolute inset-0 rounded-[50%] border-4 border-dashed border-[#ED1450]" />}
            {leyendo ? <Loader2 className="h-12 w-12 animate-spin text-[#6B7280]" /> : lista ? <CheckCircle2 className="h-20 w-20 text-[#15803D]" /> : <Icono className="h-20 w-20 text-[#A1A1AA]" strokeWidth={1.3} />}
          </div>
        )}
      </div>
      <div className="space-y-3">
        {foto?.oscura && !error && <p className="flex items-center gap-2 rounded-xl bg-[#FFF6DB] px-4 py-3 text-[15px] font-medium text-[#6B4B00]"><Sun className="h-5 w-5 shrink-0" />Salió oscura. Prueba con más luz.</p>}
        <Falla>{error || mala}</Falla>
        {foto ? (
          <>
            <button type="button" className={ROSA} disabled={ocupado} onClick={() => onSubir(foto.blob)}>{ocupado ? <><Loader2 className="h-5 w-5 animate-spin" />Enviando</> : <><Check className="h-5 w-5" />Sí, usar esta</>}</button>
            <button type="button" className={GRIS} disabled={ocupado} onClick={() => camara.current?.click()}><RotateCcw className="h-5 w-5" />Tomar otra</button>
          </>
        ) : (
          <>
            <button type="button" className={lista ? GRIS : ROSA} disabled={leyendo} onClick={() => camara.current?.click()}><Camera className="h-5 w-5" />{lista ? "Tomar otra" : "Tomar foto"}</button>
            {lista ? <button type="button" className={ROSA} onClick={onSeguir}>Continuar</button> : (
              <div className="flex gap-3">
                {!f.frontal && <button type="button" className="flex h-12 flex-1 items-center justify-center gap-2 text-base font-semibold text-[#52525B]" onClick={() => galeria.current?.click()}><Galeria className="h-5 w-5" />Ya la tengo</button>}
                {!paso.obligatorio && <button type="button" className="h-12 flex-1 text-base font-semibold text-[#52525B]" onClick={onSeguir}>Omitir</button>}
              </div>
            )}
          </>
        )}
        {entrada(camara, f.frontal ? "user" : "environment")}
        {entrada(galeria)}
      </div>
    </div>
  );
}

function Leer({ doc, onSeguir }: { doc: Doc; onSeguir: () => void }) {
  const [pagos, setPagos] = useState(false);
  const [acepta, setAcepta] = useState(false);
  return (
    <div className="flex flex-1 flex-col px-5">
      <h1 className="mt-3 text-[28px] font-bold leading-tight tracking-tight">Lee tu contrato</h1>
      <p className="mt-1.5 text-base text-[#52525B]">Revisa que los números sean los que te dijeron.</p>
      <dl className="mt-5 grid grid-cols-2 gap-2.5">
        {doc.condiciones.map(([k, v], i) => (
          <div key={k} className={cn("rounded-2xl p-3.5", i === 1 ? "bg-[#161619] text-white" : "bg-[#F4F4F6]")}><dt className={cn("text-[13px]", i === 1 ? "text-white/75" : "text-[#52525B]")}>{k}</dt><dd className="mt-0.5 break-words text-[17px] font-bold leading-snug tabular-nums">{v ?? "—"}</dd></div>
        ))}
      </dl>
      {doc.cuotas.length > 0 && (
        <div className="mt-3 rounded-2xl border border-[#E4E4E9]">
          <button type="button" aria-expanded={pagos} onClick={() => setPagos(!pagos)} className="flex h-14 w-full items-center px-4 text-base font-semibold"><span className="flex-1 text-left">Ver tus {doc.cuotas.length} pagos</span><ChevronDown className={cn("h-5 w-5 transition-transform", pagos && "rotate-180")} /></button>
          {pagos && <ul className="border-t border-[#E4E4E9] px-4 pb-2">{doc.cuotas.map((c) => <li key={c[0]} className="flex border-b border-[#F0F0F3] py-2.5 text-[15px] tabular-nums last:border-0"><span className="w-10 text-[#6B7280]">{c[0]}</span><span className="flex-1">{c[1]}</span><span className="font-semibold">{c[4]}</span></li>)}</ul>}
        </div>
      )}
      <Texto titulo="Contrato">{doc.texto}</Texto>
      {doc.pagare && <Texto titulo="Pagaré">{doc.pagare}</Texto>}
      <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-2xl bg-[#F4F4F6] p-4">
        <input type="checkbox" checked={acepta} onChange={(e) => setAcepta(e.target.checked)} className="mt-0.5 h-6 w-6 shrink-0 accent-[#D90D45]" />
        <span className="text-[15px] leading-snug">Leí {doc.pagare ? "el contrato y el pagaré" : "el contrato"}, estoy de acuerdo y acepto firmar de forma electrónica.</span>
      </label>
      <button type="button" className={cn(ROSA, "mt-4")} disabled={!acepta} onClick={onSeguir}>Ir a firmar</button>
    </div>
  );
}
const Texto = ({ titulo, children }: { titulo: string; children: string }) => (
  <section className="mt-6"><h2 className="text-lg font-bold">{titulo}</h2><p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-[#3F3F46]">{children}</p></section>
);

function Firmar({ doc, ocupado, error, onFirmar }: { doc: Doc; ocupado: boolean; error: string; onFirmar: (f: unknown) => void }) {
  const [trazos, setTrazos] = useState<number[][]>([]);
  const medida = useRef({ ancho: 0, alto: 0 });
  const [buscando, setBuscando] = useState(false);
  const lista = firmaCompleta(trazos, medida.current.ancho || 300);
  const firmar = async () => {
    setBuscando(true);
    const u = await ubicacion();
    setBuscando(false);
    onFirmar({ acepta: true, trazos, ...medida.current, ...u });
  };
  return (
    <div className="flex flex-1 flex-col px-5">
      <h1 className="mt-3 text-[28px] font-bold leading-tight tracking-tight">Firma con tu dedo</h1>
      <p className="mt-1.5 text-base text-[#52525B]">Como firmas en tu INE. Si giras el celular tienes más espacio.</p>
      <div className={cn("relative mt-5 min-h-[240px] flex-1 overflow-hidden rounded-3xl border-2 bg-[#FAFAFB]", trazos.length ? "border-[#161619]" : "border-dashed border-[#A1A1AA]")} style={{ maxHeight: 380 }}>
        <span aria-hidden className="pointer-events-none absolute inset-x-8 bottom-14 border-b-2 border-[#D4D4D8]" />
        <span aria-hidden className="pointer-events-none absolute inset-x-8 bottom-6 truncate text-center text-sm text-[#6B7280]">{doc.empresa.nombre} · {doc.folio}</span>
        <div className="absolute inset-0"><FirmaDedo trazos={trazos} onCambio={setTrazos} onMedida={(ancho, alto) => { medida.current = { ancho, alto }; }} /></div>
        {trazos.length > 0 && !ocupado && <button type="button" onClick={() => setTrazos([])} className="absolute right-3 top-3 flex h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold shadow-sm"><RotateCcw className="h-4 w-4" />Borrar</button>}
      </div>
      <div className="mt-5 space-y-3">
        <Falla>{error}</Falla>
        <button type="button" className={ROSA} disabled={!lista || ocupado || buscando} onClick={firmar}>{ocupado || buscando ? <><Loader2 className="h-5 w-5 animate-spin" />Guardando tu firma</> : "Firmar y terminar"}</button>
        <p className="flex items-start gap-2 px-1 text-[13px] text-[#6B7280]"><MapPin className="mt-0.5 h-4 w-4 shrink-0" />Guardamos la fecha, tu equipo y, si lo permites, tu ubicación. Puedes firmar sin compartirla.</p>
      </div>
    </div>
  );
}

function Listo({ codigo, nombre, empresa, firmado }: { codigo: string | null; nombre: string; empresa: string; firmado: boolean }) {
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="flex h-24 w-24 items-center justify-center rounded-full bg-[#DCFCE7]"><CheckCircle2 className="h-14 w-14 text-[#15803D]" /></span>
        <h1 className="text-[30px] font-bold leading-tight tracking-tight">Listo, {nombre}</h1>
        <p className="text-base text-[#52525B]">{firmado ? `Tu contrato quedó firmado y ${empresa} ya lo tiene.` : `${empresa} ya recibió tus fotos.`} Puedes cerrar esta página.</p>
      </div>
      <div className="space-y-6 px-5">
        {codigo && <a href={`/f/${codigo}`} className={ROSA}><Download className="h-5 w-5" />Ver y descargar mi copia</a>}
        <div className="flex justify-center"><Logo className="h-6 w-auto" /></div>
      </div>
    </div>
  );
}
