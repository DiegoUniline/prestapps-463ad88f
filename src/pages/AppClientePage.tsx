import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useMarcaEmpresa } from "@/hooks/useMarcaEmpresa";
import { cliApp, SesionVencida, type EmpresaCli, type InicioCli } from "@/lib/appCliente";
import { cliBandeja, confirmarEquipo, olvidarEquipo, type Bandeja } from "@/lib/avisosCliente";
import { rpc } from "@/lib/supabaseQuery";
import { Avisos, Promo } from "./app-cliente/Avisos";
import { Credito } from "./app-cliente/Credito";
import { Entrada } from "./app-cliente/Entrada";
import { Inicio } from "./app-cliente/Inicio";
import { Nivel } from "./app-cliente/Nivel";
import { Pagar } from "./app-cliente/Pagar";
import { AppCtx, Boton, GRIS, Hoja, type App } from "./app-cliente/piezas";
import { Enviado, Recibido, Recibo } from "./app-cliente/Recibo";
import { Renovar } from "./app-cliente/Renovar";
import { Visita } from "./app-cliente/Visita";

const leerToken = (slug: string) => { try { return localStorage.getItem(`cli_token_${slug}`); } catch { return null; } };
const guardarToken = (slug: string, t: string | null) => { try { if (t) localStorage.setItem(`cli_token_${slug}`, t); else { localStorage.removeItem(`cli_token_${slug}`); localStorage.removeItem(`cli_cobro_${slug}`); } } catch { /* sin espacio */ } };

const Cargando = () => <Hoja className="items-center justify-center"><Loader2 aria-label="Cargando" className="h-8 w-8 animate-spin text-[#5F6169]" /></Hoja>;
const Aviso = ({ titulo, texto, reintentar }: { titulo: string; texto: string; reintentar?: () => void }) => (
  <Hoja className="justify-center gap-2 px-6 text-center"><h1 className="text-2xl font-bold">{titulo}</h1><p className={GRIS}>{texto}</p>{reintentar && <Boton className="mt-4 bg-[#161619]" onClick={reintentar}>Reintentar</Boton>}</Hoja>
);

/** La app de los clientes de una empresa: finamec.com/c/<empresa> */
export default function AppClientePage() {
  const { slug: crudo = "" } = useParams();
  const slug = crudo.toLowerCase(), base = `/c/${slug}`;
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const [token, setToken] = useState(() => leerToken(slug));
  const empresa = useQuery({
    queryKey: ["cli-empresa", slug], staleTime: 60 * 60_000,
    queryFn: async () => { const { data, error } = await rpc<EmpresaCli | null>("cli_empresa", { p_slug: slug }); if (error) throw error; return data ?? null; },
  });
  const llave = useMemo(() => ["cli", slug, token?.slice(0, 12)], [slug, token]);
  const inicio = useQuery({
    queryKey: llave, enabled: !!token && !!empresa.data, staleTime: 30_000, refetchOnWindowFocus: true, refetchOnReconnect: true,
    retry: (n, e) => !(e instanceof SesionVencida) && n < 1, queryFn: () => cliApp(token!, "inicio"),
  });
  const llaveB = useMemo(() => ["cli", slug, token?.slice(0, 12), "avisos"], [slug, token]);
  const bandeja = useQuery({ queryKey: llaveB, enabled: !!token && !!empresa.data, staleTime: 30_000, refetchOnWindowFocus: true, retry: 1, queryFn: () => cliBandeja(token!) });
  // El navegador pudo cambiar o perder su dirección de avisos desde la última vez.
  const listaB = !!bandeja.data;
  useEffect(() => { if (token && listaB) void confirmarEquipo(slug, token, () => qc.getQueryData<Bandeja>(llaveB)).then((b) => b && qc.setQueryData(llaveB, b)); }, [token, listaB, slug, qc, llaveB]);
  useEffect(() => {
    const alLlegar = () => void qc.invalidateQueries({ queryKey: ["cli", slug] });
    window.addEventListener("app:avisos", alLlegar);
    return () => window.removeEventListener("app:avisos", alLlegar);
  }, [qc, slug]);
  useMarcaEmpresa(empresa.data);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  const quitar = useCallback(() => { guardarToken(slug, null); olvidarEquipo(slug); setToken(null); qc.removeQueries({ queryKey: ["cli", slug] }); }, [qc, slug]);
  const vencida = useCallback(() => { quitar(); toast("Vuelve a entrar con tu celular"); }, [quitar]);
  useEffect(() => { if (inicio.error instanceof SesionVencida) vencida(); }, [inicio.error, vencida]);

  const d = inicio.data;
  const app = useMemo<App | null>(() => (d && token ? {
    d, token, base, slug, vencida, b: bandeja.data ?? null,
    ponerB: (b) => qc.setQueryData(llaveB, b),
    salir: () => { void cliApp(token, "salir").catch(() => {}); quitar(); },
    actualizar: async () => (await qc.fetchQuery({ queryKey: llave, queryFn: () => cliApp(token, "inicio"), staleTime: 0 }).catch(() => undefined)) as InicioCli | undefined,
    hacer: async (accion, datos) => {
      try { qc.setQueryData(llave, await cliApp(token, accion, datos)); return true; } catch (e) {
        if (e instanceof SesionVencida) vencida(); else toast.error((e as Error).message);
        return false;
      }
    },
  } : null), [d, token, base, slug, vencida, quitar, qc, llave, llaveB, bandeja.data]);

  if (empresa.isLoading) return <Cargando />;
  if (empresa.error) return <Aviso titulo="No se pudo abrir" texto="Revisa tu conexión e intenta otra vez." reintentar={() => void empresa.refetch()} />;
  const e = empresa.data;
  if (!e) return <Aviso titulo="Esta app no está disponible" texto="Revisa que el enlace esté completo o pregunta en la oficina." />;
  const estilo = { "--c": e.color, "--cd": e.color === "#161619" ? "#52525B" : e.color, "--cs": `${e.color}1A` } as CSSProperties;
  return (
    <main style={estilo} className="min-h-[100dvh] bg-[#E4E4E9]">
      {!token ? <Entrada e={e} alEntrar={(t) => { guardarToken(slug, t); setToken(t); }} />
        : !app ? (inicio.error && !(inicio.error instanceof SesionVencida) ? <Aviso titulo="No se pudo abrir" texto="Revisa tu conexión e intenta otra vez." reintentar={() => void inicio.refetch()} /> : <Cargando />)
          : (
            <AppCtx.Provider value={app}>
              <Routes>
                <Route index element={<Inicio />} />
                <Route path="prestamos" element={<Credito />} />
                <Route path="pagar" element={<Pagar />} />
                <Route path="recibo/:codigo" element={<Recibo />} />
                <Route path="recibido" element={<Recibido />} />
                <Route path="enviado" element={<Enviado />} />
                <Route path="visita" element={<Visita />} />
                <Route path="nivel" element={<Nivel />} />
                <Route path="renovar" element={<Renovar />} />
                <Route path="avisos" element={<Avisos />} />
                <Route path="promo/:id" element={<Promo />} />
                <Route path="*" element={<Navigate to={base} replace />} />
              </Routes>
            </AppCtx.Provider>
          )}
    </main>
  );
}
