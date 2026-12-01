import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "node",
    pool: "threads",
    // Keep isolation on: files sharing a worker otherwise share module mocks, so
    // results depend on which files the worker count happens to put together.
    isolate: true,
  },
});
