// Metro settings of the app (task 3.16.2): Expo's defaults, plus the .wasm files that the web build of expo-sqlite loads as assets.
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
if (!config.resolver.assetExts.includes("wasm")) config.resolver.assetExts.push("wasm");

module.exports = config;
