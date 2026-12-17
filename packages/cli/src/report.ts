import { randomBytes } from "node:crypto";
import {
  reportSchema,
  type Hardware,
  type ModelInfo,
  type ProfileResult,
  type Report,
  type RuntimeInfo,
} from "@fieldllm/core";

export function slugify(value: string, maxLength = 32): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength).replace(/-+$/g, "") || "unknown";
}

export function deviceLabel(hardware: Hardware): string {
  const primary = hardware.gpus[0]?.name ?? hardware.cpu.model;
  return (
    primary
      .replace(/\(R\)|\(TM\)/gi, " ")
      .replace(/\b(CPU|Processor)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim() || "device"
  );
}

export function makeReportId(input: {
  createdAt: string;
  hardware: Hardware;
  model: ModelInfo;
  runtime: RuntimeInfo;
}): string {
  const date = input.createdAt.slice(0, 10);
  const suffix = randomBytes(2).toString("hex");
  const parts = [
    date,
    slugify(deviceLabel(input.hardware), 26),
    slugify(input.model.id, 26),
    slugify(input.runtime.name, 12),
    suffix,
  ];
  let id = parts.join("-");
  if (id.length > 120) id = `${id.slice(0, 115).replace(/-+$/g, "")}-${suffix}`;
  return id;
}

export interface BuildReportInput {
  hardware: Hardware;
  runtime: RuntimeInfo;
  model: ModelInfo;
  profiles: ProfileResult[];
  reporter?: string | null;
  notes?: string | null;
  createdAt?: string;
  id?: string;
}

export function buildReport(input: BuildReportInput): Report {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const id =
    input.id ??
    makeReportId({
      createdAt,
      hardware: input.hardware,
      model: input.model,
      runtime: input.runtime,
    });

  const candidate = {
    schemaVersion: 1,
    id,
    createdAt,
    source: "field" as const,
    reporter: input.reporter ?? null,
    hardware: input.hardware,
    runtime: input.runtime,
    model: input.model,
    profiles: input.profiles,
    notes: input.notes ?? null,
  };
  return reportSchema.parse(candidate);
}
