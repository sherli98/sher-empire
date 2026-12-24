import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return { name: "Sher Empire", short_name: "Sher Empire", start_url: "/", display: "standalone", background_color: "#09090f", theme_color: "#09090f", icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }] };
}
