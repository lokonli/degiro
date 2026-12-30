import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["ubuntu"],
  // Load exceljs from node_modules instead of bundling it: its unzipper dependency has a require() for the
  // optional @aws-sdk/client-s3, which isn't installed and would fail the build.
  serverExternalPackages: ["exceljs"],
};

export default nextConfig;
