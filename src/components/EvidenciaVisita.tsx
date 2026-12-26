import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

/** Foto y punto de una visita. La foto es privada: se abre con un enlace que caduca. */
export function EvidenciaVisita({ foto, lat, lng, precision }: { foto: string | null; lat: number | null; lng: number | null; precision: number | null }) {
  const [url, setUrl] = useState<string | null>(null);
  if (!foto && !lat) return null;
  const abrir = async () => {
    const { data, error } = await supabase.storage.from("evidencias").createSignedUrl(foto!, 600);
    if (error) toast.error("No se pudo abrir la foto");
    else setUrl(data.signedUrl);
  };
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-medium text-primary">
      {foto && !url && <button type="button" onClick={abrir}>Ver foto</button>}
      {lat && lng && <a href={`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`} target="_blank" rel="noreferrer">Ver punto{precision ? ` (±${precision} m)` : ""}</a>}
      {url && <img src={url} alt="Foto de la visita" className="max-h-64 w-full rounded-md object-contain" />}
    </div>
  );
}
