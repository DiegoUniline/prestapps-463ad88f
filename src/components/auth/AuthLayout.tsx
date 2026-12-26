import type { ReactNode } from "react";
import logoMarca from "@/assets/logo-marca.webp";

/** Cliente → cobro en el celular → pagado. Solo decorativa. */
function Ilustracion() {
  return (
    <svg viewBox="0 0 360 180" className="w-full h-auto text-foreground" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 172h352" className="text-border" />
      <circle cx="26" cy="22" r="3" className="text-muted-foreground" fill="currentColor" stroke="none" />
      <circle cx="327" cy="36" r="3.5" className="text-warning" fill="currentColor" stroke="none" />
      {/* Ficha del cliente */}
      <rect x="18" y="44" width="86" height="106" rx="8" />
      <circle cx="61" cy="72" r="14" className="fill-muted" />
      <path d="M40 98h42M45 112h32" />
      <rect x="42" y="124" width="38" height="12" rx="4" className="fill-success/20" stroke="none" />
      <g className="text-primary" strokeDasharray="4 5"><path d="M106 96c12-10 24-10 34-3M244 86c12-12 22-13 34-8" /></g>
      {/* Celular con el cobro */}
      <rect x="142" y="8" width="100" height="164" rx="15" className="fill-card" />
      <path d="M180 19h24" />
      <text x="192" y="52" textAnchor="middle" fontSize="19" fontWeight="700" fill="currentColor" stroke="none">$1,250</text>
      <rect x="153" y="64" width="78" height="20" rx="5" /><path d="M161 74h30" className="text-muted-foreground" />
      <rect x="153" y="90" width="78" height="20" rx="5" className="fill-primary/10" /><path d="M161 100h44" className="text-primary" />
      <rect x="153" y="136" width="78" height="24" rx="12" className="fill-primary" stroke="none" />
      <path d="m184 148 6 6 11-12" className="text-primary-foreground" />
      {/* Pagado */}
      <circle cx="306" cy="84" r="24" /><path d="m295 85 8 8 15-17" className="text-success" strokeWidth="3.2" />
      <g className="text-primary"><rect x="274" y="122" width="64" height="20" rx="4" className="fill-card" />
        <text x="306" y="136" textAnchor="middle" fontSize="10" fontWeight="700" letterSpacing="1" fill="currentColor" stroke="none">PAGADO</text></g>
    </svg>
  );
}

interface AuthLayoutProps {
  /** Saludo de la columna izquierda: `saludo` en negro y `resaltado` en el color de la marca. */
  saludo: string;
  resaltado: string;
  descripcion: string;
  titulo: string;
  subtitulo: ReactNode;
  children: ReactNode;
}

/** Marco de las pantallas sin sesión (entrar, registro y nueva contraseña). */
export function AuthLayout({ saludo, resaltado, descripcion, titulo, subtitulo, children }: AuthLayoutProps) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[linear-gradient(155deg,hsl(345_90%_58%),hsl(345_88%_46%)_45%,hsl(345_92%_30%))]">
      <main className="w-full max-w-md md:max-w-4xl grid md:grid-cols-2 rounded-2xl overflow-hidden bg-card text-card-foreground shadow-2xl">
        <section className="hidden md:flex flex-col justify-between gap-10 p-10">
          <div className="space-y-4">
            <h1 className="text-[28px] leading-8 font-bold tracking-tight">
              {saludo} <span className="text-primary">{resaltado}</span>
            </h1>
            <p className="text-[15px] leading-relaxed text-muted-foreground">{descripcion}</p>
          </div>
          <Ilustracion />
        </section>

        <section className="bg-background p-6 sm:p-10 space-y-6">
          <div className="flex items-center justify-center gap-3">
            <img src={logoMarca} alt="" width={143} height={174} className="h-12 w-auto dark:brightness-150" />
            <span className="text-3xl font-extrabold tracking-tight">PrestApp</span>
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold">{titulo}</h2>
            <p className="text-sm text-muted-foreground">{subtitulo}</p>
          </div>
          {children}
        </section>
      </main>
    </div>
  );
}
