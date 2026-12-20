// Zero-dependency static server for the Next.js export (`out/`).
// Used by `npm run start` after `npm run build` (output: "export").

import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = normalize(join(fileURLToPath(new URL(".", import.meta.url)), "..", "out"));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
};

if (!existsSync(join(root, "index.html"))) {
  console.error(`no export found at ${root} — run \`npm run build\` first`);
  process.exit(1);
}

http
  .createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    } catch {
      res.writeHead(400).end("bad request");
      return;
    }
    if (pathname.endsWith("/")) pathname += "index.html";

    let file = normalize(join(root, pathname));
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end("forbidden");
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      res.writeHead(301, { Location: pathname + "/" }).end();
      return;
    }
    if (!existsSync(file)) {
      // single-route app: unknown paths -> index.html (keeps deep links alive)
      file = join(root, "index.html");
      if (!existsSync(file)) {
        res.writeHead(404).end("not found");
        return;
      }
    }
    const type = MIME[extname(file).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": extname(file) === ".html" ? "no-cache" : "public, max-age=3600",
    });
    createReadStream(file).pipe(res);
  })
  .listen(port, host, () => {
    console.log(`static export served on http://${host}:${port}  (root: ${root})`);
  });
