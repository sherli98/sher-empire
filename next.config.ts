import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
  // SQL files are read at runtime, so serverless bundles must carry them.
  outputFileTracingIncludes: { "/**": ["./migrations/*.sql"] },
};
export default config;
