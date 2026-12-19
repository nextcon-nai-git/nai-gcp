import type { NextConfig } from "next";

const importFiles = [
  "./scripts/nai-document-ocr.mjs",
  "./node_modules/pdfjs-dist/legacy/build/*.mjs",
  "./node_modules/tesseract-wasm/package.json",
  "./node_modules/tesseract-wasm/dist/*",
  "./node_modules/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz",
  "./node_modules/@tesseract.js-data/por/package.json",
  "./node_modules/@napi-rs/canvas*/**/*",
  "./node_modules/sharp/**/*",
  "./node_modules/@img/**/*",
];
const nextConfig: NextConfig = {
  serverExternalPackages: [
    // O ExcelJS lê arquivos locais. O unzipper só carrega o cliente S3 ao abrir um objeto remoto.
    "unzipper",
    "libxml2-wasm",
    "pdfjs-dist",
    "genkit",
    "@genkit-ai/core",
    "@genkit-ai/firebase",
    "@genkit-ai/google-cloud",
    "@genkit-ai/google-genai",
    "@genkit-ai/anthropic",
    "@genkit-ai/compat-oai",
    "@google-cloud/logging",
    "@opentelemetry/sdk-node",
    "@opentelemetry/instrumentation-winston",
  ],
  outputFileTracingIncludes: {
    "/api/financial/cassi-xml": ["./assets/tiss/**/*", "./node_modules/libxml2-wasm/lib/**/*"],
    "/api/esocial/*": ["./assets/esocial/**/*", "./node_modules/libxml2-wasm/lib/**/*"],
    "/api/v1/esocial/*": ["./assets/esocial/**/*", "./node_modules/libxml2-wasm/lib/**/*"],
    "/api/internal/esocial-sync": ["./assets/esocial/**/*", "./node_modules/libxml2-wasm/lib/**/*"],
    "/api/pgr/*": importFiles,
    "/api/nai-importa/*": importFiles,
    "/api/financial/balances": ["./node_modules/pdfjs-dist/legacy/build/*.mjs"],
  },
  typescript: {
    // REMOVIDO: ignoreBuildErrors: true
    // TypeScript errors devem ser corrigidos, não ignorados
  },
  eslint: {
    // REMOVIDO: ignoreDuringBuilds: true
    // Lint errors devem ser tratados no CI/CD
  },
  experimental: {
    // Free the compiler heap before type checking and page generation in constrained builds.
    webpackBuildWorker: true,
    webpackMemoryOptimizations: true,
    cpus: 2,
    serverActions: {
      bodySizeLimit: "15mb",
    },
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "placehold.co",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "picsum.photos",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "firebasestorage.googleapis.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "storage.googleapis.com",
        pathname: "/**",
      },
    ],
  },
  webpack: (config) => {
    config.optimization.splitChunks = {
      chunks: "all",
      cacheGroups: {
        // Separa bibliotecas grandes em bundles distintos
        recharts: {
          test: /[\\/]node_modules[\\/](recharts)[\\/]/,
          name: "recharts",
          priority: 10,
        },
        pdfRenderer: {
          test: /[\\/]node_modules[\\/](@react-pdf|jspdf)[\\/]/,
          name: "pdf-renderer",
          priority: 10,
        },
        genkit: {
          test: /[\\/]node_modules[\\/](@genkit|genkit)[\\/]/,
          name: "genkit-ai",
          priority: 10,
        },
        firebase: {
          test: /[\\/]node_modules[\\/](firebase)[\\/]/,
          name: "firebase",
          priority: 9,
        },
      },
    };
    return config;
  },
};

export default nextConfig;
