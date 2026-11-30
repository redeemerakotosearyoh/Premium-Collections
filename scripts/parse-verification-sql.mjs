// Parses the read-only verification SQL locally with sql-formatter (a real
// PostgreSQL parser is not available on this machine). Exits non-zero on a
// parse/lex error so CI can gate the script.
import { readFile } from "node:fs/promises";
import { format } from "sql-formatter";

const [path = "supabase/review/phase-2-verification-final.sql"] =
  process.argv.slice(2);
const sql = await readFile(path, "utf8");
try {
  format(sql, { language: "postgresql" });
  console.log(`Parsed ${path} successfully.`);
} catch (error) {
  console.error(`Failed to parse ${path}:`, error.message);
  process.exitCode = 1;
}
