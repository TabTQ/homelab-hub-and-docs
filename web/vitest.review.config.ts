import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// `npm run review:mocks` renders the real app with sample data into static HTML under docs/review/ (not part of `npm test`).
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/review/**/*.review.tsx"],
    testTimeout: 30000,
  },
});
