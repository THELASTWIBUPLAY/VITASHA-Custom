import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import {
  SUPPORTED_GAME_BUILD,
  SUPPORTED_RUNNERS,
  type RunnerKind,
} from "../core/schema/types.js";
import { importExportPackage, listBackups, revertBackup } from "./service.js";

const DEFAULT_PORT = 47832;
const MAX_BODY_BYTES = 64 * 1024 * 1024; // 64 MB max for 4096x4096 PNG export ZIPs

function isAllowedOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  try {
    const u = new URL(origin);
    if (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  allowedOrigin: string | null
) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...(allowedOrigin ? { "Access-Control-Allow-Origin": allowedOrigin } : {}),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  });
  res.end(body);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("Request payload exceeds 64 MB limit.");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Expected JSON object body.");
  }
  return parsed as Record<string, unknown>;
}

function resolveSafeZipEntry(rootDir: string, entryPath: string): string {
  const normalized = entryPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.includes("..")) {
    throw new Error(`Unsafe ZIP entry path rejected: ${entryPath}`);
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, normalized);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error(`ZIP entry escapes temp root: ${entryPath}`);
  }
  return resolvedTarget;
}

/**
 * Creates a localhost-only (127.0.0.1) HTTP bridge allowing Studio UI to invoke
 * dry-run, --apply, backup listing, and 1-click revert without ever handling BYOK API keys.
 */
export function createImporterBridgeServer(): http.Server {
  return http.createServer(async (req, res) => {
    const allowedOrigin = isAllowedOrigin(req.headers.origin);

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...(allowedOrigin ? { "Access-Control-Allow-Origin": allowedOrigin } : {}),
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        Vary: "Origin",
      });
      res.end();
      return;
    }

    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    try {
      if (req.method === "GET" && reqUrl.pathname === "/health") {
        sendJson(
          res,
          200,
          {
            ok: true,
            service: "itasha-importer-bridge",
            supportedBuild: SUPPORTED_GAME_BUILD,
            runners: SUPPORTED_RUNNERS,
          },
          allowedOrigin
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/api/backups") {
        const modsRoot = reqUrl.searchParams.get("modsRoot");
        if (!modsRoot) {
          sendJson(res, 400, { error: "Missing 'modsRoot' query parameter." }, allowedOrigin);
          return;
        }
        const backups = await listBackups(modsRoot);
        sendJson(res, 200, { backups }, allowedOrigin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/import") {
        const body = await readJsonBody(req);
        const runner = body.runner as RunnerKind;
        const modsRoot = typeof body.modsRoot === "string" ? body.modsRoot.trim() : "";
        const exportZipBase64 =
          typeof body.exportZipBase64 === "string" ? body.exportZipBase64 : "";
        const dryRun = typeof body.dryRun === "boolean" ? body.dryRun : true;
        const strictRegistry =
          typeof body.strictRegistry === "boolean" ? body.strictRegistry : false;
        const includeDds = typeof body.includeDds === "boolean" ? body.includeDds : false;

        if (!SUPPORTED_RUNNERS.includes(runner)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runner)}'.` }, allowedOrigin);
          return;
        }
        if (!modsRoot) {
          sendJson(res, 400, { error: "Missing 'modsRoot' path." }, allowedOrigin);
          return;
        }
        if (!exportZipBase64) {
          sendJson(res, 400, { error: "Missing 'exportZipBase64' payload." }, allowedOrigin);
          return;
        }

        const zipBytes = new Uint8Array(Buffer.from(exportZipBase64, "base64"));
        const entries = unzipSync(zipBytes);
        const tmpExportDir = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-bridge-export-"));

        try {
          for (const [relPath, bytes] of Object.entries(entries)) {
            if (relPath.endsWith("/")) continue;
            const dst = resolveSafeZipEntry(tmpExportDir, relPath);
            await fs.mkdir(path.dirname(dst), { recursive: true });
            await fs.writeFile(dst, bytes);
          }

          const result = await importExportPackage({
            exportDir: tmpExportDir,
            runner,
            modsRoot,
            dryRun,
            strictRegistry,
            includeDds,
          });
          sendJson(res, result.status === "rejected" ? 422 : 200, result, allowedOrigin);
        } finally {
          await fs.rm(tmpExportDir, { recursive: true, force: true });
        }
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/revert") {
        const body = await readJsonBody(req);
        const targetPath =
          typeof body.targetPath === "string" ? body.targetPath.trim() : "";
        if (!targetPath) {
          sendJson(res, 400, { error: "Missing 'targetPath'." }, allowedOrigin);
          return;
        }
        const result = await revertBackup(targetPath);
        sendJson(res, result.status === "rejected" ? 422 : 200, result, allowedOrigin);
        return;
      }

      sendJson(res, 404, { error: "Not found" }, allowedOrigin);
    } catch (err) {
      sendJson(
        res,
        400,
        { error: err instanceof Error ? err.message : String(err) },
        allowedOrigin
      );
    }
  });
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const port = Number(process.env.ITASHA_BRIDGE_PORT ?? DEFAULT_PORT);
  const server = createImporterBridgeServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(
      `ITASHA Custom Local Importer Bridge listening on http://127.0.0.1:${port} (build ${SUPPORTED_GAME_BUILD})`
    );
  });
}
