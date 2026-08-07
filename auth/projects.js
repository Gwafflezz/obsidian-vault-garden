// Configuration of private project tiers and paths.
// Used by both Node ESM (server.mjs local) and Vercel Edge Middleware (middleware.ts).
module.exports = {
  // Optional public path prefixes that bypass gating
  publicPrefixes: [],

  // Home paths that should remain accessible to public users
  homePaths: ["/"],

  // List of private projects requiring password protection
  // Each project matches notes starting with `prefix` and uses the password set in `env`.
  privateProjects: [
    {
      key: "private_demo",
      label: "Private Demo Project",
      prefix: "/PrivateDemo",
      landing: "/PrivateDemo/Dashboard/",
      env: "PW_PRIVATE_DEMO",
    },
  ],
};
