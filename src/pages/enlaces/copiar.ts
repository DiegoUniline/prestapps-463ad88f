import { toast } from "sonner";

export const copiarEnlace = (url: string) => navigator.clipboard.writeText(url).then(() => toast.success("Enlace copiado"), () => toast.info(url, { duration: 15_000 }));
