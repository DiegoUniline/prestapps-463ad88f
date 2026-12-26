import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { installErrorReporter } from "./lib/errorReporter";
import { instalarAjusteKpi } from "./lib/ajusteKpi";
import { iniciarPwa } from "./lib/pwa";
import "./index.css";

installErrorReporter();
instalarAjusteKpi();

iniciarPwa();

createRoot(document.getElementById("root")!).render(<App />);
