import { createFileRoute } from "@tanstack/react-router";
import { LandingPage, alternateLinks, englishCopy } from "@/components/landing-page";

const preview = import.meta.env.DEV && import.meta.env.MODE === "page-to-ai"
  ? await import("@/components/page-to-ai-preview")
  : null;

const title = "Page to PDF — Full Page Screenshot";
const description =
  "Capture a logged-in dashboard or private page as PNG or PDF, then give the file to an AI.";

export const Route = createFileRoute("/")({
  head: () => preview ? preview.pageToAiPreviewHead("en") : ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: "https://page-to-pdf-screenshot.vercel.app/" },
    ],
    links: alternateLinks,
  }),
  component: () => preview ? <preview.PageToAiPreview lang="en" /> : <LandingPage copy={englishCopy} />,
});
