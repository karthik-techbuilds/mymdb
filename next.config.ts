import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Browse and My list became one Library tab; keep old links and installed shortcuts working.
  async redirects() {
    return [
      { source: "/browse", destination: "/library", permanent: false },
      { source: "/me", destination: "/library?mode=mine", permanent: false },
    ];
  },
};

export default nextConfig;
