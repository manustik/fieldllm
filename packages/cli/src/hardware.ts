import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import type { Gpu, Hardware } from "@fieldllm/core";

const execFileAsync = promisify(execFile);

async function run(command: string, args: string[], timeoutMs = 8000): Promise<string | null> {
  try {
    const result = await execFileAsync(command, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return String(result.stdout ?? "");
  } catch {
    return null;
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

async function detectNvidiaGpus(): Promise<Gpu[]> {
  const output = await run("nvidia-smi", [
    "--query-gpu=name,memory.total,driver_version",
    "--format=csv,noheader,nounits",
  ]);
  if (!output) return [];
  const gpus: Gpu[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [namePart, memoryPart, driverPart] = trimmed.split(",").map((part) => part.trim());
    if (!namePart) continue;
    const memoryMiB = Number(memoryPart);
    const vramGb = Number.isFinite(memoryMiB) && memoryMiB > 0 ? round1(memoryMiB / 1024) : null;
    const gpu: Gpu = { name: namePart, vramGb, backend: "cuda" };
    if (driverPart) gpu.driver = driverPart;
    gpus.push(gpu);
  }
  return gpus;
}

interface WindowsVideoController {
  Name?: string;
  DriverVersion?: string;
}

async function detectWindowsGpus(existing: Gpu[]): Promise<Gpu[]> {
  const script =
    "Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion | ConvertTo-Json -Compress";
  const output = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], 12000);
  if (!output) return [];
  let parsed: WindowsVideoController | WindowsVideoController[];
  try {
    parsed = JSON.parse(output.trim()) as WindowsVideoController | WindowsVideoController[];
  } catch {
    return [];
  }
  const controllers = Array.isArray(parsed) ? parsed : [parsed];
  const existingNames = existing.map((gpu) => gpu.name.toLowerCase());
  const gpus: Gpu[] = [];
  for (const controller of controllers) {
    const name = controller.Name?.trim();
    if (!name) continue;
    if (/microsoft basic display|microsoft remote display|remote display adapter/i.test(name)) continue;
    const lower = name.toLowerCase();
    if (existingNames.some((existingName) => existingName.includes(lower) || lower.includes(existingName))) {
      continue;
    }
    // Win32_VideoController.AdapterRAM is a 32-bit field and unreliable above 4 GB,
    // so VRAM is left unknown on this path.
    gpus.push({ name, vramGb: null, backend: "unknown" });
  }
  return gpus;
}

async function detectMacGpus(): Promise<Gpu[]> {
  const output = await run("system_profiler", ["SPDisplaysDataType"], 12000);
  if (!output) return [];
  const names: string[] = [];
  const regex = /Chipset Model:\s*(.+)/g;
  let match = regex.exec(output);
  while (match !== null) {
    const name = match[1]?.trim();
    if (name && !names.includes(name)) names.push(name);
    match = regex.exec(output);
  }
  return names.map((name) => ({ name, vramGb: null, backend: "metal" as const }));
}

async function detectLinuxGpus(nvidiaFound: boolean): Promise<Gpu[]> {
  const output = await run("lspci", [], 5000);
  if (!output) return [];
  const gpus: Gpu[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (!/VGA compatible controller|3D controller|Display controller/i.test(line)) continue;
    if (nvidiaFound && /nvidia/i.test(line)) continue;
    const colonIndex = line.indexOf(": ");
    const name = (colonIndex === -1 ? line : line.slice(colonIndex + 2)).replace(/\s*\(rev [^)]+\)\s*$/i, "").trim();
    if (name) gpus.push({ name, vramGb: null, backend: "unknown" });
  }
  return gpus;
}

function dedupeGpus(gpus: Gpu[]): Gpu[] {
  const byKey = new Map<string, Gpu>();
  for (const gpu of gpus) {
    const key = gpu.name.toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, gpu);
      continue;
    }
    if (existing.vramGb == null && gpu.vramGb != null) byKey.set(key, { ...existing, vramGb: gpu.vramGb, backend: gpu.backend ?? existing.backend });
  }
  return [...byKey.values()];
}

/**
 * Detects hardware locally. No hostname, username, serial or IP address is collected:
 * only what is needed to interpret benchmark numbers.
 */
export async function detectHardware(): Promise<Hardware> {
  const platform = os.platform();
  const osName: Hardware["os"] =
    platform === "win32" ? "windows" : platform === "darwin" ? "macos" : platform === "linux" ? "linux" : "other";
  const cpus = os.cpus();
  const cpuModel = (cpus[0]?.model ?? os.arch()).replace(/\s+/g, " ").trim();
  const ramGb = round1(os.totalmem() / 1024 ** 3);

  const nvidiaGpus = await detectNvidiaGpus();
  let gpus: Gpu[] = [...nvidiaGpus];
  try {
    if (osName === "windows") gpus = gpus.concat(await detectWindowsGpus(gpus));
    else if (osName === "macos") gpus = gpus.concat(await detectMacGpus());
    else if (osName === "linux") gpus = gpus.concat(await detectLinuxGpus(nvidiaGpus.length > 0));
  } catch {
    // GPU detection is best-effort; bench still works CPU-only.
  }

  return {
    os: osName,
    osVersion: os.release(),
    arch: os.arch(),
    cpu: { model: cpuModel || os.arch(), logicalCores: Math.max(1, cpus.length) },
    ramGb,
    gpus: dedupeGpus(gpus),
  };
}
