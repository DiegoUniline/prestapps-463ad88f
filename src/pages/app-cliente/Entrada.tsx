import { useEffect, useState } from "react";
import { toast } from "sonner";
import LOGO from "@/assets/marca/logo.svg";
import type { EmpresaCli } from "@/lib/appCliente";
import { llamarFuncion } from "@/lib/funciones";
import { Boton, GRIS, Hoja } from "./piezas";

const ESPERA = 45;
// 0 gris, 1 verde, 2 color de la empresa
const CUADROS = [0, 0, 1, 0, 1, 0, 1, 1, 2, 1, 1, 1, 1, 1, 1];

export function Entrada({ e, alEntrar }: { e: EmpresaCli; alEntrar: (token: string) => void }) {
  const [telefono, setTelefono] = useState("");
  const [codigo, setCodigo] = useState("");
  const [paso, setPaso] = useState<"telefono" | "codigo">("telefono");
  const [ocupado, setOcupado] = useState(false);
  const [falta, setFalta] = useState(0);
  const digitos = telefono.replace(/\D/g, "");
  useEffect(() => {
    if (!falta) return;
    const t = setTimeout(() => setFalta((x) => x - 1), 1000);
    return () => clearTimeout(t);
  }, [falta]);

  const correr = async (f: () => Promise<void>) => {
    if (ocupado) return;
    setOcupado(true);
    try { await f(); } catch (x) { toast.error((x as Error).message); } finally { setOcupado(false); }
  };
  const pedir = () => correr(async () => {
    await llamarFuncion("app-cliente", { action: "codigo", slug: e.slug, telefono: digitos });
    setPaso("codigo"); setCodigo(""); setFalta(ESPERA);
  });
  const entrar = (c: string) => correr(async () => {
    const { token } = await llamarFuncion<{ token: string }>("app-cliente", { action: "entrar", slug: e.slug, telefono: digitos, codigo: c });
    toast.dismiss();
    alEntrar(token);
  });

  const campo = "flex h-[62px] items-center gap-3 rounded-[18px] bg-[#F4F4F6] px-[18px] focus-within:ring-2 focus-within:ring-[var(--c)]";
  return (
    <Hoja className="bg-[#161619]">
      <div aria-hidden className="grid grid-cols-5 gap-2 px-6 pt-[calc(1.5rem+env(safe-area-inset-top))]">
        {CUADROS.map((c, i) => <span key={i} className={`aspect-[62/54] rounded-2xl ${["bg-[#26262B]", "bg-[#15803D]", "bg-[var(--cd)]"][c]}`} />)}
      </div>
      <div className="space-y-2.5 px-6 pb-8 pt-7 text-white">
        <p className="text-base font-semibold text-[#B4B5BD]">{e.nombre}</p>
        <h1 className="text-[38px] font-bold leading-[1.05] tracking-[-0.03em]">Tus préstamos y tus pagos, aquí</h1>
      </div>
      <div className="mt-auto rounded-t-[32px] bg-white px-6 pb-[calc(1.6rem+env(safe-area-inset-bottom))] pt-6">
        {paso === "telefono" ? (
          <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); void pedir(); }}>
            <label className="block text-[15px] font-semibold">Tu celular
              <span className={`mt-2 ${campo}`}><span className={`text-xl font-semibold ${GRIS}`}>+{e.lada}</span>
                <input type="tel" inputMode="tel" autoComplete="tel-national" value={telefono} onChange={(x) => setTelefono(x.target.value.replace(/[^\d ]/g, "").slice(0, 16))} className="w-0 min-w-0 flex-1 bg-transparent text-[22px] font-bold outline-none" />
              </span>
            </label>
            <Boton type="submit" cargando={ocupado} disabled={digitos.length < 8}>Recibir código por WhatsApp</Boton>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); void entrar(codigo); }}>
            <label className="block text-[15px] font-semibold">Código de 6 números
              <span className={`mt-2 ${campo}`}>
                <input autoFocus inputMode="numeric" autoComplete="one-time-code" value={codigo} aria-describedby="ayuda"
                  onChange={(x) => { const c = x.target.value.replace(/\D/g, "").slice(0, 6); setCodigo(c); if (c.length === 6 && codigo.length < 6) void entrar(c); }}
                  className="w-0 min-w-0 flex-1 bg-transparent text-center text-[28px] font-bold tracking-[0.3em] outline-none" />
              </span>
            </label>
            <p id="ayuda" className={`text-[14px] leading-snug ${GRIS}`}>Te lo mandamos por WhatsApp al {telefono.trim()}. Si no llega, revisa que sea el número que registraste con {e.nombre}.</p>
            <Boton type="submit" cargando={ocupado} disabled={codigo.length < 6}>Entrar</Boton>
            <div className="flex justify-between">
              <button type="button" onClick={() => setPaso("telefono")} className="h-11 text-[15px] font-semibold">Cambiar número</button>
              <button type="button" disabled={falta > 0 || ocupado} onClick={() => void pedir()} className="h-11 text-[15px] font-semibold tabular-nums disabled:text-[#5F6169]">{falta ? `Otro código en ${falta} s` : "Mandar otro código"}</button>
            </div>
          </form>
        )}
        <div className="flex justify-center pt-5"><img src={LOGO} alt="FINAMEC" className="h-5 w-auto" /></div>
      </div>
    </Hoja>
  );
}
