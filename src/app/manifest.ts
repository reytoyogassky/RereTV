import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "RereTv — TV Online",
    short_name: "RereTv",
    description: "Nonton channel TV online langsung dari browser.",
    start_url: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#050711",
    theme_color: "#050711",
    lang: "id",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
