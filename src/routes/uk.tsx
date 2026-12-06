import { createFileRoute } from "@tanstack/react-router";
import { LandingPage, landingHead } from "@/components/landing-page";

export const Route = createFileRoute("/uk")({
  head: () => landingHead("uk"),
  component: () => <LandingPage lang="uk" />,
});
