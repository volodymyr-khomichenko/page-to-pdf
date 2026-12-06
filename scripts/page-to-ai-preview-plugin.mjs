import { developmentDownloadPath, packDevelopmentExtension } from "./dev-extension-package.mjs";

export function pageToAiPreviewPlugin() {
  return {
    name: "page-to-ai-development-preview",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(developmentDownloadPath, (req, res, next) => {
        if (!["GET", "HEAD"].includes(req.method) || req.url !== "/") return next();
        const { bytes, name } = packDevelopmentExtension(server.config.root);
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${name}"`,
          "Content-Length": bytes.length,
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
        });
        res.end(req.method === "HEAD" ? undefined : bytes);
      });
    },
  };
}
