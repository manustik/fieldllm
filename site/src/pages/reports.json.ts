import type { APIRoute } from "astro";
import { loadReports } from "../lib/reports";

export const GET: APIRoute = () => {
  const reports = loadReports();
  const payload = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    license: "CC BY 4.0",
    count: reports.length,
    reports,
  };
  return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
};
