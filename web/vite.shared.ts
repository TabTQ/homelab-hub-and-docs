// Vite plugins shared by the four app configs.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const BOOT = resolve(__dirname, "src/shared/theme-boot.js");

/**
 * Puts src/shared/theme-boot.js into <head> as a blocking script before anything else, so the saved theme is applied
 * before the first paint. It is emitted as a hashed file under assets/ (CSP script-src 'self' allows it; an inline script
 * would need 'unsafe-inline').
 */
export function themeBoot(): Plugin {
  const code = readFileSync(BOOT, "utf8");
  const file = `assets/theme-boot-${createHash("sha256").update(code).digest("hex").slice(0, 8)}.js`;
  let base = "/";
  return {
    name: "theme-boot",
    configResolved(c) {
      base = c.base;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0].endsWith("/" + file)) {
          res.setHeader("Content-Type", "text/javascript");
          res.end(code);
        } else next();
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: file, source: code });
    },
    transformIndexHtml() {
      const href = base === "./" ? `./${file}` : `${base}${file}`;
      return [{ tag: "script", attrs: { src: href }, injectTo: "head-prepend" }];
    },
  };
}

/**
 * Gives every build an id (a hash of the emitted file names, which change with their content) and writes it into the
 * service worker (__BUILD_VERSION__), so its caches are per build, old ones are pruned when the new worker activates, and
 * the browser sees a changed sw.js after every deploy (which is what starts the "New version available" toast).
 */
export function buildVersion(swFile = "sw.js"): Plugin {
  let outDir = "";
  let id = "dev";
  return {
    name: "build-version",
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    generateBundle(_opts, bundle) {
      id = createHash("sha256").update(Object.keys(bundle).sort().join("\n")).digest("hex").slice(0, 10);
    },
    closeBundle() {
      const sw = resolve(outDir, swFile);
      if (!existsSync(sw)) return;
      writeFileSync(sw, readFileSync(sw, "utf8").split("__BUILD_VERSION__").join(id));
    },
  };
}
