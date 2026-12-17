import { z } from "zod";
import { reportSchema } from "./schema.js";

/**
 * JSON Schema (draft 2020-12) for report files, for editors, docs and
 * third-party validation. Generated from the same Zod schema the CLI uses.
 */
export function reportJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(reportSchema, {
    target: "draft-2020-12",
    io: "output",
  }) as Record<string, unknown>;
}
