import { z } from "zod";

export const HealthState = z.enum(["ok", "degraded", "down"]);
export type HealthState = z.infer<typeof HealthState>;

/** GET /system/health. */
export const SystemHealth = z.object({
  gateway: z.object({ state: HealthState, version: z.string() }),
  services: z.array(
    z.object({
      name: z.string(),
      state: HealthState,
      version: z.string().nullable(),
      checks: z.record(z.string(), z.string()),
    }),
  ),
});
export type SystemHealth = z.infer<typeof SystemHealth>;
