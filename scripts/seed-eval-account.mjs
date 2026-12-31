import fs from "node:fs";
import bcrypt from "bcryptjs";
import pg from "pg";

const { Client } = pg;
let dbUrl = process.env.DATABASE_URL || "";
if (!dbUrl && fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith("#") || !s.includes("=")) continue;
    const i = s.indexOf("=");
    if (s.slice(0, i).trim() === "DATABASE_URL") {
      dbUrl = s.slice(i + 1).trim().replace(/^["']|["']$/g, "");
      break;
    }
  }
}
if (!dbUrl) {
  console.error("[ERROR] DATABASE_URL not set in .env.");
  process.exit(1);
}

const client = new Client({ connectionString: dbUrl });
await client.connect();
const hash = await bcrypt.hash("VSP-mQxYre7DjRLF", 10);
const existing = await client.query("SELECT id FROM users WHERE email = $1", ["organizer@vigilai.pro"]);
if (existing.rows.length > 0) {
  await client.query(
    "UPDATE users SET password_hash = $1, role = 'organizer', failed_logins = 0, locked_until = NULL WHERE email = $2",
    [hash, "organizer@vigilai.pro"],
  );
} else {
  await client.query(
    "INSERT INTO users (email, name, role, password_hash, department, failed_logins) VALUES ($1, $2, 'organizer', $3, $4, 0)",
    ["organizer@vigilai.pro", "Evaluation Supervisor (Control)", hash, "Operations"],
  );
}
console.log("[OK] Control evaluation account ready: organizer@vigilai.pro");
await client.end();
