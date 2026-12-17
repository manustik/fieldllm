const BASE = import.meta.env.BASE_URL || "/";

/**
 * Prefixes a site-root-relative path with Astro's configured base, so links
 * keep working when the site is deployed under a subpath (GitHub Pages project
 * sites) and locally with the default root base.
 */
export function withBase(path = "/"): string {
  const cleanBase = BASE.endsWith("/") ? BASE.slice(0, -1) : BASE;
  const cleanPath = path.replace(/^\/+/, "");
  return `${cleanBase}/${cleanPath}`;
}
