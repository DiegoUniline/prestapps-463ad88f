import logo from "@/assets/marca/logo.svg";
import logoBlanco from "@/assets/marca/logo-white.svg";
import simbolo from "@/assets/marca/symbol.svg";
import simboloBlanco from "@/assets/marca/symbol-white.svg";
import { MARCA } from "@/config/marca";
import { cn } from "@/lib/utils";

interface LogoProps {
  /** Solo el símbolo (menú contraído); el logo completo ya incluye el nombre. */
  simbolo?: boolean;
  /** Siempre en blanco, para fondos oscuros fijos. Si no, sigue el tema claro/oscuro. */
  blanco?: boolean;
  /** Da solo el ancho o solo el alto: la otra medida es automática. */
  className?: string;
}

export function Logo({ simbolo: soloSimbolo, blanco, className }: LogoProps) {
  const [width, height] = soloSimbolo ? [280, 277] : [1265, 277];
  const claro = soloSimbolo ? simbolo : logo;
  const oscuro = soloSimbolo ? simboloBlanco : logoBlanco;
  const img = (src: string, extra?: string) => <img src={src} alt={MARCA.nombre} width={width} height={height} className={cn(className, extra)} />;
  if (blanco) return img(oscuro);
  return <>{img(claro, "dark:hidden")}{img(oscuro, "hidden dark:block")}</>;
}
