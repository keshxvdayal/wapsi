export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, message: string, details?: unknown) => new AppError(400, code, message, details);
export const unauthorized = (message = "Please sign in") => new AppError(401, "unauthorized", message);
export const forbidden = (message = "You don't have access to this") => new AppError(403, "forbidden", message);
export const notFound = (what = "Not found") => new AppError(404, "not_found", what);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
export const paymentRequired = (message: string, details?: unknown) => new AppError(402, "plan_limit", message, details);

/** Map Postgres errors we deliberately rely on to API errors. */
export function mapPgError(e: unknown): AppError | null {
  const err = e as { code?: string; constraint?: string; message?: string };
  if (err.code === "23514" && err.constraint === "guest_balance_non_negative")
    return conflict("insufficient_balance", "Not enough balance for this redemption");
  if (err.code === "P0001") return conflict("append_only", "This record can't be changed");
  if (err.code === "23505" && err.constraint === "loyalty_programs_one_live")
    return conflict("program_already_live", "This brand already has a live program. Pause it first.");
  return null;
}
