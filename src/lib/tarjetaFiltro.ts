import type { KeyboardEvent } from "react";

/** Vuelve una tarjeta un botón que filtra (estilo en index.css, [data-filtro]). Sin `alTocar` queda como tarjeta normal. */
export function tarjetaFiltro(activa: boolean, alTocar?: (() => void) | null) {
  if (!alTocar) return {};
  return {
    role: "button",
    tabIndex: 0,
    "aria-pressed": activa,
    "data-filtro": activa ? "activo" : "",
    onClick: alTocar,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      alTocar();
    },
  };
}

/** Tarjeta ligada a un filtro de un solo valor: tocarla lo pone y volver a tocarla lo quita. */
export const filtraPor = <T extends string>(actual: T, valor: T, todos: T, poner: (v: T) => void) =>
  tarjetaFiltro(actual === valor && valor !== todos, () => poner(actual === valor ? todos : valor));
