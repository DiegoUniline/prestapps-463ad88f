import { IconoFace } from "@/components/IconoFace";
import { useVerMensajes } from "@/hooks/useWaPanel";
import { useLocation, useNavigate } from "react-router-dom";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/stores/authStore";
import { isSuperAdmin } from "@/components/SuperAdminGuard";
import {
  CircleUser, Download,
  Menu, LayoutDashboard, ClipboardCheck, CreditCard, Users, Wallet,
  HandCoins, Bell, FileText, PieChart, CalendarCheck, CalendarCheck2, Settings, UserCheck,
  Building2, MessageSquare, Users2, Gauge, Star, Receipt, Percent,
  MapPin, ClipboardList, BookOpen, Cog, FileInput, ShieldCheck,
  RefreshCw, ScrollText, Route, LogOut, Moon, Sun, Landmark, type LucideIcon, MessageCircle, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { abrirFaceId } from "@/components/FaceId";
import { nombreFace, useFaceId } from "@/lib/faceId";
import { useInstalar } from "@/hooks/useInstalar";
import { CandadoPlan } from "@/components/FuncionDelPlan";
import { usePlan } from "@/hooks/usePlan";
import { funcionDeRuta } from "@/lib/planes";
import { puente, seVeAqui } from "@/lib/puente";
import { aplicarActualizacion, buscarActualizacion } from "@/lib/pwa";

interface NavTab {
  title: string;
  url: string;
  icon: LucideIcon;
  roles: string[];
  superAdminOnly?: boolean;
}

const allMenuItems: { section: string; items: NavTab[] }[] = [
  {
    section: "Plataforma",
    items: [
      { title: "Administrar empresas", url: "/super-admin", icon: Building2, roles: ["admin"], superAdminOnly: true },
      { title: "Círculo de Crédito", url: "/sa-buro", icon: Landmark, roles: ["admin"], superAdminOnly: true },
    ],
  },
  {
    section: "Principal",
    items: [
      { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard, roles: ["admin", "supervisor", "cobrador"] },
    ],
  },
  {
    section: "Operaciones",
    items: [
      { title: "Mi Cobranza", url: "/mi-cobranza", icon: HandCoins, roles: ["admin", "supervisor", "cobrador"] },
      { title: "Supervisión", url: "/supervision", icon: UserCheck, roles: ["admin", "supervisor"] },
      { title: "Cierre del día", url: "/cierre", icon: CalendarCheck2, roles: ["admin", "supervisor"] },
      { title: "Volver a prestar", url: "/prestar", icon: RefreshCw, roles: ["admin"] },
      { title: "Cobranza Diaria", url: "/cobranza", icon: ClipboardCheck, roles: ["admin", "supervisor", "cobrador"] },
      { title: "Préstamos", url: "/prestamos", icon: CreditCard, roles: ["admin", "supervisor", "cobrador"] },
      { title: "Pagos", url: "/pagos", icon: Wallet, roles: ["admin", "supervisor", "cobrador"] },
      { title: "Promesas", url: "/promesas", icon: CalendarCheck, roles: ["admin", "supervisor", "cobrador"] },
      { title: "Solicitudes", url: "/solicitudes", icon: FileInput, roles: ["admin", "supervisor", "cobrador"] },
    ],
  },
  {
    section: "Clientes y CRM",
    items: [
      { title: "Mensajes", url: "/mensajes", icon: MessageCircle, roles: ["admin", "supervisor", "cobrador"] },
      { title: "Clientes", url: "/clientes", icon: Users, roles: ["admin", "supervisor"] },
      { title: "App de clientes", url: "/app-clientes", icon: Smartphone, roles: ["admin"] },
      { title: "CRM Cobranza", url: "/crm", icon: Users2, roles: ["admin", "supervisor"] },
      { title: "Riesgo", url: "/riesgo", icon: Gauge, roles: ["admin", "supervisor"] },
      { title: "Lead Scoring", url: "/scoring", icon: Star, roles: ["admin", "supervisor"] },
      { title: "Alertas", url: "/alertas", icon: Bell, roles: ["admin", "supervisor"] },
      { title: "Mapa GPS", url: "/mapa-gps", icon: MapPin, roles: ["admin", "supervisor"] },
    ],
  },
  {
    section: "Finanzas",
    items: [
      { title: "Cajas", url: "/cajas", icon: Wallet, roles: ["admin"] },
      { title: "Gastos", url: "/gastos", icon: Receipt, roles: ["admin"] },
      { title: "Comisiones", url: "/comisiones", icon: Percent, roles: ["admin"] },
      { title: "Liquidar Ruta", url: "/liquidar-ruta", icon: ClipboardList, roles: ["admin"] },
      { title: "Rentabilidad", url: "/rentabilidad", icon: PieChart, roles: ["admin"] },
      { title: "Reportes", url: "/reportes", icon: FileText, roles: ["admin", "supervisor"] },
    ],
  },
  {
    section: "Equipo",
    items: [
      { title: "Cobradores", url: "/cobradores", icon: UserCheck, roles: ["admin"] },
      { title: "Rutas", url: "/rutas", icon: Route, roles: ["admin"] },
      { title: "Usuarios", url: "/usuarios", icon: Settings, roles: ["admin"] },
    ],
  },
  {
    section: "Configuración",
    items: [
      { title: "Config. Empresa", url: "/configuracion", icon: Cog, roles: ["admin"] },
      { title: "Catálogos", url: "/catalogos", icon: BookOpen, roles: ["admin"] },
      { title: "WhatsApp", url: "/whatsapp", icon: MessageSquare, roles: ["admin"] },
      { title: "Permisos", url: "/permisos", icon: ShieldCheck, roles: ["admin"] },
      { title: "Auditoría", url: "/auditoria", icon: ScrollText, roles: ["admin"] },
    ],
  },
];

async function actualizar() {
  if (!navigator.onLine) { toast.info("Sin conexión. Busca la actualización cuando vuelva la señal"); return; }
  const aviso = toast.loading("Buscando actualización");
  const hay = await buscarActualizacion();
  toast.dismiss(aviso);
  if (hay) aplicarActualizacion(); else toast.success("Ya tienes la versión más reciente");
}

export function MobileMenuSheet({ role }: { role: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const instalar = useInstalar();
  const face = useFaceId((s) => s.admite);

  const verMensajes = useVerMensajes();
  const { incluye } = usePlan();
  const abierta = (ruta: string) => { const f = funcionDeRuta(ruta); return !f || role === "admin" || incluye(f); };
  const superAdmin = isSuperAdmin(useAuthStore((s) => s.user?.email));

  const isActive = (path: string) =>
    location.pathname === path || (path !== "/" && location.pathname.startsWith(path));

  const visibleSections = allMenuItems
    .map((s) => ({
      ...s,
      items: s.items.filter((i) => i.roles.includes(role) && abierta(i.url) && seVeAqui(i.url) && (!i.superAdminOnly || superAdmin) && (i.url !== "/mensajes" || verMensajes)),
    }))
    .filter((s) => s.items.length > 0);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8">
          <Menu className="h-5 w-5" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-[280px] p-0">
        <ScrollArea className="h-full">
          <div className="px-4 py-5 space-y-5">
            {visibleSections.map((section) => (
              <div key={section.section}>
                <p className="text-[10px] uppercase tracking-widest font-semibold text-muted-foreground mb-2">
                  {section.section}
                </p>
                <div className="space-y-0.5">
                  {section.items.map((item) => (
                    <button
                      key={item.url}
                      data-ruta={item.url}
                      onClick={() => {
                        navigate(item.url);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm transition-colors",
                        isActive(item.url)
                          ? "bg-primary/10 text-primary font-medium"
                          : "text-foreground hover:bg-muted"
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      <span>{item.title}</span>
                      <CandadoPlan ruta={item.url} />
                    </button>
                  ))}
                </div>
              </div>
            ))}

            <div className="border-t pt-4 mt-2">
              <button
                onClick={toggleTheme}
                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors"
              >
                {theme === "light" ? <Moon className="h-4 w-4 shrink-0" /> : <Sun className="h-4 w-4 shrink-0" />}
                <span>{theme === "light" ? "Modo oscuro" : "Modo claro"}</span>
              </button>
              {face && (
                <button
                  onClick={() => { setOpen(false); abrirFaceId(); }}
                  className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors"
                >
                  <IconoFace className="h-4 w-4 shrink-0" />
                  <span>Entrar con {nombreFace()}</span>
                </button>
              )}
              {instalar && (
                <button
                  onClick={() => { setOpen(false); instalar(); }}
                  className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span>Instalar app</span>
                </button>
              )}
              <button
                onClick={() => { setOpen(false); navigate("/cuenta"); }}
                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors"
              >
                <CircleUser className="h-4 w-4 shrink-0" />
                <span>Mi cuenta</span>
              </button>
              {!puente() && (
                <button
                  onClick={() => { setOpen(false); void actualizar(); }}
                  className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors"
                >
                  <RefreshCw className="h-4 w-4 shrink-0" />
                  <span>Actualizar app</span>
                </button>
              )}
              <button
                onClick={() => { setOpen(false); signOut(); }}
                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm text-destructive hover:bg-destructive/10 transition-colors"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>Cerrar sesión</span>
              </button>
            </div>
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
