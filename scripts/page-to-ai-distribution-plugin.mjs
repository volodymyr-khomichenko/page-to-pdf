import { packExtension } from "./pack-extension.mjs";

const previousDownloadPath = "page-to-pdf.zip";

export function pageToAiDistributionPlugin() {
  let root;
  return {
    name: "page-to-ai-distribution",
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!["GET", "HEAD"].includes(req.method)) return next();
        const url = new URL(req.url, "http://localhost");
        if (url.pathname !== `/${previousDownloadPath}` &&
          !/^\/downloads\/page-to-ai-[\d.]+\.zip$/.test(url.pathname)) return next();
        const { bytes, name } = packExtension({ root });
        if (url.pathname !== `/${previousDownloadPath}` && url.pathname !== `/downloads/${name}`) return next();
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${name}"`,
          "Content-Length": bytes.length,
          "Cache-Control": "no-cache",
        });
        res.end(req.method === "HEAD" ? undefined : bytes);
      });
    },
    generateBundle() {
      if (this.environment.name !== "client") return;
      const { bytes, name } = packExtension({ root });
      for (const fileName of [`downloads/${name}`, previousDownloadPath]) {
        this.emitFile({ type: "asset", fileName, source: bytes });
      }
    },
  };
}
