/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Vigil Sentinel Pro",
    short_name: "Vigil Pro",
    description:
      "Real-time AI vision command center for multi-camera monitoring, automated attendance, PPE safety compliance, and photo/PDF verification.",
    start_url: "/",
    display: "standalone",
    background_color: "#070b14",
    theme_color: "#0ea5e9",
    orientation: "any",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
