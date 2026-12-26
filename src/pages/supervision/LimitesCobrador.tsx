import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pedir, type Integrante } from "@/lib/supervision";
import { errorMessage } from "@/lib/utils";

export function LimitesCobrador({ persona, cerrar }: { persona: Integrante; cerrar: () => void }) {
  const queryClient = useQueryClient();
  const [meta, setMeta] = useState(persona.meta ? String(persona.meta) : "");
  const [tope, setTope] = useState(persona.tope ? String(persona.tope) : "");
  const [todos, setTodos] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const malo = (v: string) => v !== "" && !(Number(v) > 0);

  const guardar = async () => {
    setOcupado(true);
    try {
      await pedir("cobrador_limites", { p_cobrador: persona.id, p_tope: tope ? Number(tope) : null, p_meta: meta ? Number(meta) : null, p_todos: todos });
      toast.success("Meta y tope guardados");
      void queryClient.invalidateQueries({ queryKey: ["supervision"] });
      cerrar();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && cerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Meta y tope de {persona.nombre}</DialogTitle>
          <DialogDescription>Deja un campo vacío para quitarlo. El tope avisa, no impide cobrar.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="meta-dia">Meta de cobro por día</Label>
            <Input id="meta-dia" type="number" inputMode="decimal" min="0" value={meta} onChange={(e) => setMeta(e.target.value)} placeholder="Sin meta" /></div>
          <div className="space-y-1.5"><Label htmlFor="tope-ef">Tope de efectivo en mano</Label>
            <Input id="tope-ef" type="number" inputMode="decimal" min="0" value={tope} onChange={(e) => setTope(e.target.value)} placeholder="Sin tope" /></div>
          <label className="flex min-h-10 items-center gap-3 text-sm"><Checkbox checked={todos} onCheckedChange={(v) => setTodos(v === true)} />Aplicar a todos los cobradores</label>
          <Button className="w-full" disabled={ocupado || malo(meta) || malo(tope)} onClick={guardar}>{ocupado && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Guardar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
