import type { FastifyBaseLogger, FastifyInstance, RawReplyDefaultExpression, RawRequestDefaultExpression, RawServerDefault } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";

export type App = FastifyInstance<RawServerDefault, RawRequestDefaultExpression, RawReplyDefaultExpression, FastifyBaseLogger, TypeBoxTypeProvider>;

export const Uuid = Type.String({ format: "uuid" });
export const IdParams = Type.Object({ id: Uuid });
export const Paise = Type.Integer({ minimum: 0, maximum: 1_000_000_000_00 });
export const Phone = Type.String({ minLength: 6, maxLength: 20, description: "Any format; normalised to E.164 (+91 default)" });
export const MonthDay = Type.String({ pattern: "^(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$", description: "MM-DD" });
