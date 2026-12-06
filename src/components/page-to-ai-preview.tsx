import { Link } from "@tanstack/react-router";
import {
  ArrowDown, ArrowDownToLine, ArrowUpRight, Clipboard, Crop, Expand, File,
  Files, Image as ImageIcon, Scan, Shield, ShieldCheck,
} from "lucide-react";
import manifest from "../../extension/manifest.json";
import capture from "@/assets/page-to-ai/capture.webp";
import prepareEn from "@/assets/page-to-ai/prepare-en.webp";
import prepareUk from "@/assets/page-to-ai/prepare-uk.webp";
import resultEn from "@/assets/page-to-ai/result-en.webp";
import resultUk from "@/assets/page-to-ai/result-uk.webp";
import shareEn from "@/assets/page-to-ai/share-en.webp";
import shareUk from "@/assets/page-to-ai/share-uk.webp";
import socialEn from "@/assets/page-to-ai/social-en.jpg";
import socialUk from "@/assets/page-to-ai/social-uk.jpg";
import { landingContent } from "./page-to-ai-copy";
import previewCss from "./page-to-ai-preview.css?url";

type Language = keyof typeof landingContent;

const site = "https://page-to-pdf-screenshot.vercel.app";
const privacyPolicy = "https://khomichenko.com/privacy-policy/#page-to-pdf";
const downloadPath = "/__page-to-ai/download";
const extensionVersion = manifest.version_name;
const zipName = `page-to-pdf-${extensionVersion}.zip`;
const featureIcons = [Scan, Clipboard, Crop, Shield, Expand, ImageIcon, File, Files];
const sectionIds = ["how-it-works", "features", "privacy"];

const screenshots = {
  en: { result: resultEn, prepare: prepareEn, share: shareEn, social: socialEn },
  uk: { result: resultUk, prepare: prepareUk, share: shareUk, social: socialUk },
};

export function pageToAiPreviewHead(lang: Language) {
  const copy = landingContent[lang];
  const route = lang === "uk" ? "/uk" : "/";
  const previewOrigin = import.meta.env.VITE_PAGE_TO_AI_PREVIEW_ORIGIN || "http://localhost:3000";
  const social = new URL(screenshots[lang].social, previewOrigin).href;
  return {
    meta: [
      { title: copy.title },
      { name: "description", content: copy.description },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Page to AI" },
      { property: "og:title", content: copy.title },
      { property: "og:description", content: copy.description },
      { property: "og:url", content: site + route },
      { property: "og:locale", content: lang === "uk" ? "uk_UA" : "en_US" },
      { property: "og:locale:alternate", content: lang === "uk" ? "en_US" : "uk_UA" },
      { property: "og:image", content: social },
      { property: "og:image:alt", content: copy.ogAlt },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: copy.title },
      { name: "twitter:description", content: copy.description },
      { name: "twitter:image", content: social },
      { name: "twitter:image:alt", content: copy.ogAlt },
    ],
    links: [
      { rel: "stylesheet", href: previewCss },
      { rel: "canonical", href: site + route },
      { rel: "alternate", hrefLang: "en", href: site + "/" },
      { rel: "alternate", hrefLang: "uk", href: site + "/uk" },
      { rel: "alternate", hrefLang: "x-default", href: site + "/" },
    ],
  };
}

function DownloadButton({ label }: { label: string }) {
  return (
    <a className="ai-button ai-primary" href={downloadPath} download={zipName}>
      <ArrowDownToLine size={17} aria-hidden="true" />
      {label}
    </a>
  );
}

export function PageToAiPreview({ lang }: { lang: Language }) {
  const copy = landingContent[lang];
  const images = screenshots[lang];
  const steps = [
    { src: capture, width: 1120, height: 390 },
    { src: images.prepare, width: 1048, height: 405 },
    { src: images.share, width: 1120, height: 425 },
  ];

  return (
    <div className="ai-site" id="top">
      <a href="#main" className="ai-skip">{copy.skip}</a>
      <header className="ai-header">
        <div className="ai-wrap ai-header-row">
          <a className="ai-brand" href="#top">
            <img src="/brand/icon32.png" width="32" height="32" alt="" />
            Page to AI
          </a>
          <nav className="ai-nav" aria-label={lang === "uk" ? "Розділи" : "Sections"}>
            {copy.nav.map((label, i) => <a key={label} href={`#${sectionIds[i]}`}>{label}</a>)}
          </nav>
          <nav className="ai-language" aria-label={copy.language}>
            {lang === "en"
              ? <span aria-current="page" lang="en">EN</span>
              : <Link to="/" hrefLang="en" lang="en" aria-label="EN — English">EN</Link>}
            {lang === "uk"
              ? <span aria-current="page" lang="uk">UA</span>
              : <Link to="/uk" hrefLang="uk" lang="uk" aria-label="UA — Українська">UA</Link>}
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="ai-wrap ai-hero" aria-labelledby="ai-headline">
          <div className="ai-hero-copy">
            <p className="ai-kicker">{copy.preview}</p>
            <h1 id="ai-headline">{copy.headline[0]} <span>{copy.headline[1]}</span></h1>
            <p className="ai-intro">{copy.intro}</p>
            <div className="ai-actions">
              <DownloadButton label={copy.download} />
              <a className="ai-button ai-secondary" href="#how-it-works">
                {copy.howLink}
                <ArrowDown size={15} aria-hidden="true" />
              </a>
            </div>
            <p className="ai-install-note"><span className="ai-version">{extensionVersion}</span> {copy.installNote}</p>
          </div>
          <figure className="ai-hero-figure">
            <img src={images.result} alt={copy.resultAlt} width="1120" height="696" fetchPriority="high" />
            <figcaption>{copy.resultNote}<span>{extensionVersion}</span></figcaption>
          </figure>
        </section>

        <section className="ai-wrap ai-section" id="how-it-works" aria-labelledby="ai-workflow-heading">
          <h2 id="ai-workflow-heading">{copy.workflow.title}</h2>
          <ol className="ai-workflow">
            {copy.workflow.steps.map((step, i) => (
              <li key={step.title} className="ai-step">
                <div className="ai-step-image">
                  <img {...steps[i]} alt={step.alt} loading="lazy" />
                </div>
                <div className="ai-step-text">
                  <span className="ai-step-number" aria-hidden="true">{i + 1}</span>
                  <div><h3>{step.title}</h3><p>{step.body}</p></div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="ai-wrap ai-section" id="features" aria-labelledby="ai-features-heading">
          <h2 id="ai-features-heading">{copy.features.title}</h2>
          <div className="ai-feature-preview">
            <img src={images.result} width="1120" height="696" loading="lazy" alt={copy.resultAlt} />
          </div>
          <ul className="ai-feature-list">
            {copy.features.items.map(({ title, body }, i) => {
              const Icon = featureIcons[i];
              return (
                <li key={title}>
                  <Icon size={20} aria-hidden="true" />
                  <div><h3>{title}</h3><p>{body}</p></div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="ai-wrap ai-section ai-split" aria-labelledby="ai-use-heading">
          <h2 id="ai-use-heading">{copy.uses.title}</h2>
          <dl className="ai-use-list">
            {copy.uses.items.map(({ title, body }) => (
              <div key={title}><dt>{title}</dt><dd>{body}</dd></div>
            ))}
          </dl>
        </section>

        <section className="ai-wrap ai-section ai-split" id="privacy" aria-labelledby="ai-privacy-heading">
          <div>
            <ShieldCheck className="ai-privacy-icon" size={28} aria-hidden="true" />
            <h2 id="ai-privacy-heading">{copy.privacy.title}</h2>
          </div>
          <div className="ai-privacy-content">
            <p>{copy.privacy.lead}</p>
            <ul>{copy.privacy.bullets.map((line) => <li key={line}>{line}</li>)}</ul>
            <a className="ai-text-link" href={privacyPolicy} rel="noreferrer" target="_blank">
              {copy.privacy.policy}<ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </div>
        </section>

        <section className="ai-wrap ai-section ai-split ai-install" id="installation" aria-labelledby="ai-install-heading">
          <div>
            <h2 id="ai-install-heading">{copy.install.title}</h2>
            <div className="ai-install-action">
              <DownloadButton label={copy.download} />
              <p className="ai-install-note">{zipName}</p>
            </div>
          </div>
          <ol>{copy.install.steps.map((step) => <li key={step}>{step}</li>)}</ol>
        </section>

        <section className="ai-wrap ai-section ai-split" aria-labelledby="ai-faq-heading">
          <h2 id="ai-faq-heading">{copy.faq.title}</h2>
          <div className="ai-faq">
            {copy.faq.items.map(({ title, body }) => (
              <details key={title}><summary>{title}</summary><p>{body}</p></details>
            ))}
          </div>
        </section>
      </main>

      <footer className="ai-footer">
        <div className="ai-wrap">
          <div className="ai-brand"><img src="/brand/icon32.png" width="26" height="26" alt="" />Page to AI</div>
          <a href="https://khomichenko.com/" target="_blank" rel="noreferrer">{copy.footer}</a>
        </div>
      </footer>
    </div>
  );
}
