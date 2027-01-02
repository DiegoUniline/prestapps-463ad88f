-- En su propio archivo: un valor nuevo no se puede usar en la misma transacción que lo crea.
ALTER TYPE public.prestamo_modalidad ADD VALUE IF NOT EXISTS 'interes';
