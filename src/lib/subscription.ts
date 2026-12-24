/**
 * Calculate total monthly cost for a plan + extra users.
 */
export function calcularCostoMensual(
  precioBase: number,
  usuariosIncluidos: number,
  precioUsuarioExtra: number,
  numUsuarios: number,
  descuento: number = 0
): { subtotal: number; descuentoMonto: number; total: number; extraUsers: number } {
  const extraUsers = Math.max(0, numUsuarios - usuariosIncluidos);
  const subtotal = precioBase + (extraUsers * precioUsuarioExtra);
  const descuentoMonto = subtotal * (descuento / 100);
  const total = subtotal - descuentoMonto;
  return { subtotal, descuentoMonto, total, extraUsers };
}
