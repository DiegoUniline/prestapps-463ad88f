import { Fingerprint, ScanFace } from "lucide-react";
import { nombreFace } from "@/lib/faceId";

/** El dibujo de lo que usa este teléfono: rostro o huella. */
export const IconoFace = ({ className }: { className?: string }) => (nombreFace() === "huella" ? <Fingerprint className={className} /> : <ScanFace className={className} />);
