import { useState } from "react";
import { toast } from "sonner";
import { TecladoPin } from "@/components/PantallaPin";
import { crearPin } from "@/lib/boveda";
import { ligarPin } from "@/lib/faceId";
import { useAuthStore } from "@/stores/authStore";
import { Hoja } from "./piezas";

const FACILES = /^(\d)\1+$|^(012345|123456|234567|345678|456789|987654|876543|765432|654321|543210)$/;

export function HojaPin({ cerrar }: { cerrar: () => void }) {
  const userId = useAuthStore((s) => s.user?.id);
  const [primero, setPrimero] = useState("");
  return (
    <Hoja abierta cerrar={cerrar} titulo="PIN de este teléfono" detalle="Guarda tu ruta en el teléfono para abrirla sin señal. Se bloquea sola a los 5 minutos de salir.">
      <TecladoPin key={primero ? "b" : "a"} titulo={primero ? "Repite el PIN" : "Elige 6 dígitos"} alCompletar={async (pin) => {
        if (!primero) {
          if (FACILES.test(pin)) return "Ese PIN es muy fácil. Elige otro";
          setPrimero(pin);
          return;
        }
        if (pin !== primero) { setPrimero(""); toast.error("Los PIN no coinciden. Empieza de nuevo"); return; }
        try {
          await crearPin(userId!, pin);
        } catch {
          setPrimero("");
          toast.error("Este navegador no permite guardar datos. Sal del modo incógnito e intenta de nuevo");
          return;
        }
        toast.success("Listo. Ya puedes abrir tu ruta sin señal");
        cerrar();
        void ligarPin(userId!, pin);
      }} />
    </Hoja>
  );
}
