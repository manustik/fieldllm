import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { fetchRuntimeVersion, probeRuntime } from "../src/runtimes.js";

interface MockRoute {
  status?: number;
  body: string;
  contentType?: string;
}

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

async function startServer(routes: Record<string, MockRoute>): Promise<{ baseUrl: string; origin: string }> {
  const server = createServer((request, response) => {
    const route = request.method === "GET" ? routes[request.url ?? ""] : undefined;
    if (!route) {
      response.writeHead(404, { "content-type": "application/json" }).end("{}");
      return;
    }
    response
      .writeHead(route.status ?? 200, { "content-type": route.contentType ?? "application/json" })
      .end(route.body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${address.port}`;
  return { baseUrl: `${origin}/v1`, origin };
}

const modelsRoute: MockRoute = {
  body: JSON.stringify({ data: [{ id: "mock:1b" }] }),
};

describe("runtime version detection", () => {
  it("reads plain-text vLLM /version responses", async () => {
    const { baseUrl } = await startServer({
      "/v1/models": modelsRoute,
      "/version": { body: "0.11.0\n", contentType: "text/plain" },
    });
    expect(await fetchRuntimeVersion("vllm", baseUrl)).toBe("0.11.0");
    expect(await probeRuntime("vllm", baseUrl)).toEqual({
      name: "vllm",
      baseUrl,
      version: "0.11.0",
      models: ["mock:1b"],
    });
  });

  it("reads JSON version payloads and ignores HTML or oversized responses", async () => {
    const json = await startServer({
      "/v1/models": modelsRoute,
      "/version": { body: JSON.stringify({ version: "1.2.3" }) },
    });
    expect(await fetchRuntimeVersion("vllm", json.baseUrl)).toBe("1.2.3");

    const html = await startServer({
      "/version": { body: "<html>not a version</html>", contentType: "text/html" },
    });
    expect(await fetchRuntimeVersion("vllm", html.baseUrl)).toBeNull();

    const oversized = await startServer({
      "/version": { body: "1.0.0 " + "x".repeat(200), contentType: "text/plain" },
    });
    expect(await fetchRuntimeVersion("vllm", oversized.baseUrl)).toBeNull();
  });

  it("reads llama.cpp build_info from /props and falls back to version keys", async () => {
    const props = await startServer({
      "/v1/models": modelsRoute,
      "/props": { body: JSON.stringify({ build_info: "b4567-deadbeef", model_path: "x" }) },
    });
    expect(await fetchRuntimeVersion("llama-cpp", props.baseUrl)).toBe("b4567-deadbeef");
    expect(await probeRuntime("llama-cpp", props.baseUrl)).toEqual({
      name: "llama-cpp",
      baseUrl: props.baseUrl,
      version: "b4567-deadbeef",
      models: ["mock:1b"],
    });

    const versionKey = await startServer({
      "/props": { body: JSON.stringify({ version: "b1-abc" }) },
    });
    expect(await fetchRuntimeVersion("llama-cpp", versionKey.baseUrl)).toBe("b1-abc");
  });

  it("keeps Ollama version lookup and leaves other runtimes unaffected", async () => {
    const { baseUrl, origin } = await startServer({
      "/v1/models": modelsRoute,
      "/api/version": { body: JSON.stringify({ version: "0.40.23" }) },
    });
    expect(await probeRuntime("ollama", baseUrl)).toMatchObject({
      name: "ollama",
      version: "0.40.23",
    });
    expect(await probeRuntime("lm-studio", `${origin}/v1`)).toMatchObject({
      name: "lm-studio",
      version: null,
    });
    expect(await fetchRuntimeVersion("openai-compatible", baseUrl)).toBeNull();
  });

  it("returns null when version endpoints are missing or malformed", async () => {
    const missing = await startServer({ "/v1/models": modelsRoute });
    expect(await probeRuntime("vllm", missing.baseUrl)).toMatchObject({ version: null });
    expect(await probeRuntime("llama-cpp", missing.baseUrl)).toMatchObject({ version: null });

    const malformed = await startServer({
      "/props": { body: "{ not json" },
      "/version": { body: "" },
    });
    expect(await fetchRuntimeVersion("llama-cpp", malformed.baseUrl)).toBeNull();
    expect(await fetchRuntimeVersion("vllm", malformed.baseUrl)).toBeNull();
  });
});
