import { createFileRoute } from "@tanstack/react-router";
import { LandingPage, landingHead } from "@/components/landing-page";

export const Route = createFileRoute("/")({
  head: () => landingHead("en"),
  component: () => <LandingPage lang="en" />,
});
