import type { APIRoute } from "astro";
import { verdictForProfile } from "fieldllm-core";
import { gpuLabel } from "../lib/format";
import { loadReports } from "../lib/reports";
import { SITE } from "../lib/site";
import { withBase } from "../lib/url";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const MAX_ENTRIES = 30;

export const GET: APIRoute = ({ site }) => {
  const siteRoot = site ?? new URL("https://manustik.github.io");
  const reports = loadReports().slice(0, MAX_ENTRIES);
  const feedUrl = new URL(withBase("feed.xml"), siteRoot).href;
  const homeUrl = new URL(withBase("/"), siteRoot).href;
  const updated = reports[0]?.createdAt ?? new Date().toISOString();

  const entries = reports.map((report) => {
    const reportUrl = new URL(withBase(`reports/${report.id}/`), siteRoot).href;
    const runtime = `${report.runtime.name}${report.runtime.version ? ` ${report.runtime.version}` : ""}`;
    const verdicts = report.profiles
      .map((profile) => `${profile.profile}: ${verdictForProfile(profile) ?? "no verdict"}`)
      .join("; ");
    const summary = `${report.model.id} on ${gpuLabel(report)} - runtime ${runtime}${verdicts ? ` - ${verdicts}` : ""}`;
    return [
      "  <entry>",
      `    <id>${escapeXml(reportUrl)}</id>`,
      `    <title>${escapeXml(`${report.model.id} on ${gpuLabel(report)}`)}</title>`,
      `    <link rel="alternate" href="${escapeXml(reportUrl)}"/>`,
      `    <updated>${escapeXml(report.createdAt)}</updated>`,
      `    <summary>${escapeXml(summary)}</summary>`,
      `    <author><name>${escapeXml(report.reporter ?? "fieldllm community")}</name></author>`,
      `    <category term="${escapeXml(report.model.id)}"/>`,
      `    <category term="${escapeXml(report.runtime.name)}"/>`,
      "  </entry>",
    ].join("\n");
  });

  const xml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    `  <title>${escapeXml(SITE.name)} - field reports</title>`,
    `  <subtitle>${escapeXml(SITE.description)}</subtitle>`,
    `  <link href="${escapeXml(feedUrl)}" rel="self" type="application/atom+xml"/>`,
    `  <link href="${escapeXml(homeUrl)}" rel="alternate" type="text/html"/>`,
    `  <id>${escapeXml(feedUrl)}</id>`,
    `  <updated>${escapeXml(updated)}</updated>`,
    `  <author><name>${escapeXml(SITE.name)}</name><uri>${escapeXml(SITE.repoUrl)}</uri></author>`,
    `  <rights>${escapeXml(`Data ${SITE.dataLicense}`)}</rights>`,
    ...entries,
    "</feed>",
    "",
  ].join("\n");

  return new Response(xml, {
    headers: { "content-type": "application/atom+xml; charset=utf-8" },
  });
};
