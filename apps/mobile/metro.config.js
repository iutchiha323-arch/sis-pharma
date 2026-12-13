// Metro settings of the app (tasks 3.16.2 and 3.16.5): Expo's defaults, plus
// - the .wasm files that the web build of expo-sqlite loads as assets (3.16.2);
// - the two headers that SQLite WASM needs on the web (3.16.5): without them the browser hides SharedArrayBuffer and the database
//   cannot open. They are sent by the DEV server only. A production host must send the same two headers (task 12.7).
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
if (!config.resolver.assetExts.includes("wasm")) config.resolver.assetExts.push("wasm");

const enhanceMiddleware = config.server && config.server.enhanceMiddleware;
config.server = {
  ...config.server,
  enhanceMiddleware: (middleware, server) => {
    const next = enhanceMiddleware ? enhanceMiddleware(middleware, server) : middleware;
    return (req, res, done) => {
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      return next(req, res, done);
    };
  },
};

module.exports = config;
