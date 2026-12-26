import { useState } from "react";
import { Download, Plus, Share, X } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useGuia, useInstalar } from "@/hooks/useInstalar";
import { useIsMobile } from "@/hooks/use-mobile";

const VISTO = "instalar_despues";
const DIAS_30 = 30 * 86_400_000;

/** Invitación en el teléfono: una vez cada 30 días. */
export function TarjetaInstalar() {
  const accion = useInstalar();
  const movil = useIsMobile();
  const [oculta, setOculta] = useState(() => { try { return Date.now() - Number(localStorage.getItem(VISTO) || 0) < DIAS_30; } catch { return true; } });
  if (!accion || !movil || oculta) return null;
  const cerrar = () => { setOculta(true); try { localStorage.setItem(VISTO, String(Date.now())); } catch { /* sin espacio */ } };
  return (
    <section aria-label="Instalar la app" className="mb-3 flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-3">
      <img src="/marca/icon-192.png?v=1" alt="" width={44} height={44} className="rounded-[10px]" />
      <p className="min-w-0 flex-1 text-[13px] leading-snug"><b className="block text-sm">Instala FINAMEC</b>Ábrela desde tu pantalla de inicio</p>
      <button type="button" onClick={accion} className="h-11 shrink-0 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground">Instalar</button>
      <button type="button" onClick={cerrar} aria-label="Ahora no" className="-mr-1 flex h-11 w-8 shrink-0 items-center justify-center text-muted-foreground"><X className="h-4 w-4" /></button>
    </section>
  );
}

/** El iPhone no permite instalar con un botón: se muestran los pasos. */
export function GuiaInstalar() {
  const abierta = useGuia((s) => s.abierta);
  const pasos = [
    { icono: Share, texto: <>Toca <b>Compartir</b> en la barra del navegador</> },
    { icono: Plus, texto: <>Elige <b>Agregar a inicio</b>. Si no la ves, desliza la lista</> },
    { icono: Download, texto: <>Toca <b>Agregar</b> y abre FINAMEC desde el icono</> },
  ];
  return (
    <Sheet open={abierta} onOpenChange={(o) => useGuia.setState({ abierta: o })}>
      <SheetContent side="bottom" className="rounded-t-3xl px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-5">
        <SheetHeader className="space-y-0.5 pr-8 text-left">
          <SheetTitle>Instalar en tu iPhone</SheetTitle>
          <SheetDescription className="text-[13px]">Tendrás que iniciar sesión una vez en la app instalada.</SheetDescription>
        </SheetHeader>
        <ol className="mt-4 space-y-3">
          {pasos.map(({ icono: Icono, texto }, i) => (
            <li key={i} className="flex items-center gap-3 text-[15px]">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted"><Icono className="h-5 w-5" /></span>
              <span>{texto}</span>
            </li>
          ))}
        </ol>
      </SheetContent>
    </Sheet>
  );
}
