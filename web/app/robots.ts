import type { MetadataRoute } from "next";
import { buildRobots } from "@/lib/robots";

// Served at /robots.txt and built once at build time: it reads no request data.
// The rules and why they are what they are: lib/robots.ts.
export default function robots(): MetadataRoute.Robots {
  return buildRobots();
}
