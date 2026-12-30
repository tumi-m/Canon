import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // a second build side by side: the e2e suite builds the app with accounts on as well as off
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // seven megabytes of furniture: kept for a day, and shown from the shelf while a newer one is looked for.
  // the files by the folders they are in, and not everything under /room: a page at that address was kept as well
  headers: async () =>
    ["/room/:folder(light|models|surfaces)/:file+", "/room/:outside(night|heath).webp"].map((source) => ({
      source,
      headers: [{ key: "cache-control", value: "public, max-age=86400, stale-while-revalidate=2592000" }],
    })),
  // a word with a dot in it is a file's, so the middleware lets it by. this is asked when there turns out to be no such
  // file: no handle has one either, and it is the finished page for that which is sent, and not the empty one a canon's is
  rewrites: async () => ({ afterFiles: [{ source: "/:word([^/]*\\.[^/]*)", destination: "/nobody/lives/here" }] }),
  images: {
    // youtube's own thumbnail cdn. the only remote host the product loads,
    // and it is the official endpoint for artwork we are already linking to.
    remotePatterns: [{ protocol: "https", hostname: "i.ytimg.com" }],
  },
};

export default nextConfig;
