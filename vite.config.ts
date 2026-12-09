import fs from "node:fs";
import { defineConfig, type Plugin } from "vite";

const base = process.env.SITE_BASE ?? "/redline/";
const origin = process.env.SITE_ORIGIN ?? "https://wangyz1999.github.io";

/**
 * The SEO and icon tags live in brand/head.html (owned with the logo and the social image);
 * they replace `<!-- head -->` in index.html. `%BASE%` and `%URL%` expand to the base path and
 * the absolute site URL, so canonical and og:image links stay right under a custom domain.
 */
function head(): Plugin {
  return {
    name: "redline-head",
    transformIndexHtml(html) {
      const file = new URL("./brand/head.html", import.meta.url);
      const tags = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      const expand = (s: string) => s.replaceAll("%BASE%", base).replaceAll("%URL%", origin + base);
      return html.replace("<!-- head -->", expand(tags).trim());
    },
  };
}

export default defineConfig({
  base,
  plugins: [head()],
  build: { target: "es2022", assetsInlineLimit: 0 },
});
