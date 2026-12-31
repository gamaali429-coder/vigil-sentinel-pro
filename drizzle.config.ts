import { defineConfig } from "drizzle-kit";

// Load DATABASE_URL from .env / .env.local (Node >= 20.12) so drizzle-kit uses the same DB as Next.js.
const loader = (process as NodeJS.Process & { loadEnvFile?: (path?: string) => void }).loadEnvFile;
for (const file of [".env.local", ".env"]) {
  try {
    if (!process.env.DATABASE_URL && loader) loader(file);
  } catch {
    /* file missing — ignore */
  }
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set. Add it to .env (see .env.example).");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  dbCredentials: { url: process.env.DATABASE_URL },
});
