import { IconoFace } from "@/components/IconoFace";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Logo } from "@/components/shared/Logo";
import { Link } from "react-router-dom";
import { useTheme } from "@/contexts/ThemeContext";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { useAuth } from "@/contexts/AuthContext";
import { useCurrentUserRole } from "@/hooks/useCurrentUserRole";
import { isSuperAdmin } from "@/components/SuperAdminGuard";
import { Moon, Sun, Building2, Download, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MobileMenuSheet } from "@/components/MobileMenuSheet";
import { abrirFaceId } from "@/components/FaceId";
import { nombreFace, useFaceId } from "@/lib/faceId";
import { useInstalar } from "@/hooks/useInstalar";
import { NotificationBell } from "@/components/NotificationBell";

export function TopBar() {
  const { theme, toggleTheme } = useTheme();
  const { empresaId, empresas, setEmpresaId } = useEmpresa();
  const { user, signOut } = useAuth();
  const { role } = useCurrentUserRole();
  const instalar = useInstalar();
  const face = useFaceId((s) => s.admite);

  const initials = user?.email?.slice(0, 2).toUpperCase() || "??";
  const roleLabel: Record<string, string> = { admin: "Admin", supervisor: "Supervisor", cobrador: "Cobrador" };
  const showEmpresaSwitcher = isSuperAdmin(user?.email) && empresas.length > 1;

  return (
    <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border/70 bg-background/90 px-3 shadow-[0_10px_30px_-28px_rgba(15,23,42,.5)] backdrop-blur-xl md:px-4">
      <div className="flex items-center gap-2">
        <SidebarTrigger className="hidden md:flex" />
        <div className="flex md:hidden items-center gap-2">
          <MobileMenuSheet role={role} />
          <Logo className="h-[22px] w-auto" />
        </div>
      </div>
      <div className="flex items-center gap-1.5 md:gap-3">
        {showEmpresaSwitcher && (
          <div className="hidden md:flex items-center gap-2">
            <Building2 className="h-4 w-4 text-muted-foreground" />
            <Select value={empresaId} onValueChange={setEmpresaId}>
              <SelectTrigger className="w-48 h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {empresas.map((e) => (
                  <SelectItem key={e.id} value={e.id}>{e.nombre}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {instalar && <Button variant="ghost" size="sm" className="hidden h-8 gap-1.5 md:inline-flex" onClick={instalar}><Download className="h-4 w-4" />Instalar</Button>}
        <NotificationBell />
        {face && (
          <Button variant="ghost" size="icon" className="hidden h-8 w-8 md:inline-flex" aria-label={`Entrar con ${nombreFace()}`} title={`Entrar con ${nombreFace()}`} onClick={abrirFaceId}>
            <IconoFace className="h-4 w-4" />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="hidden h-8 w-8 md:inline-flex" onClick={toggleTheme}>
          {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </Button>
        <Badge variant="secondary" className="text-[10px] h-6 hidden md:flex">{roleLabel[role] || role}</Badge>
        <Link to="/cuenta" aria-label="Mi cuenta" title="Mi cuenta">
          <Avatar className="h-8 w-8 border border-border/70">
            <AvatarFallback className="bg-primary text-primary-foreground text-xs">{initials}</AvatarFallback>
          </Avatar>
        </Link>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={signOut}>
              <LogOut className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Cerrar sesión</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}
