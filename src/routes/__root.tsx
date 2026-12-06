import { createRootRoute, HeadContent, Outlet, Scripts, useRouterState } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import appCss from "../styles.css?url";

const landingPreview = import.meta.env.DEV && import.meta.env.MODE === "page-to-ai";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#2449D8" },
      { property: "og:image", content: "https://page-to-pdf-screenshot.vercel.app/og.png" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: "https://page-to-pdf-screenshot.vercel.app/og.png" },
    ],
    links: [
      { rel: "icon", type: "image/png", href: "/brand/icon32.png", sizes: "32x32" },
      { rel: "icon", type: "image/svg+xml", href: "/brand/icon32.svg" },
      { rel: "stylesheet", href: appCss },
      ...(import.meta.env.PROD || landingPreview
        ? []
        : [
            { rel: "manifest", href: "/__grok/manifest.webmanifest" },
            { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
          ]),
      ...(landingPreview
        ? []
        : [
            { rel: "preconnect", href: "https://fonts.googleapis.com" },
            { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" as const },
            {
              rel: "stylesheet",
              href: "https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&display=swap",
            },
          ]),
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const lang = pathname === "/uk" || pathname.startsWith("/uk/") ? "uk" : "en";
  return (
    <html lang={lang} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  );
}
