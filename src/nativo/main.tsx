// Entrada de la app del teléfono (vite.app.config.ts la usa en lugar de src/main.tsx).
import "../index.css";
import { registrarPuente } from "@/lib/puente";
import { avisos, compartir, equipo, prepararEquipo, version, yaAbrio } from "./equipo";
import { cargarSesion, face, sesion } from "./sesion";

registrarPuente({ equipo, sesion, face, avisos, compartir, version });
prepararEquipo();

// La sesión se lee del llavero antes de cargar lo que la usa.
void cargarSesion().then(async () => {
  const [{ createRoot }, { default: App }, { installErrorReporter }, { instalarAjusteKpi }] = await Promise.all([
    import("react-dom/client"), import("../App"), import("@/lib/errorReporter"), import("@/lib/ajusteKpi"),
  ]);
  installErrorReporter();
  instalarAjusteKpi();
  createRoot(document.getElementById("root")!).render(<App />);
  yaAbrio();
});
