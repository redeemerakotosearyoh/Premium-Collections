import assert from "node:assert/strict";
import test from "node:test";
import { spawnSupabaseDatabaseLint } from "../scripts/supabase-db-lint.js";

test("secure database lint passes the password only through the child environment", () => {
  let captured;
  const result = { status: 0 };
  assert.equal(
    spawnSupabaseDatabaseLint("db-password-test", (...arguments_) => {
      captured = arguments_;
      return result;
    }),
    result,
  );

  assert.equal(captured[0], "supabase");
  assert.deepEqual(captured[1], ["db", "lint", "--remote"]);
  assert.equal(captured[2].env.SUPABASE_DB_PASSWORD, "db-password-test");
  assert.equal(captured[2].stdio, "inherit");
  assert.equal(captured[2].cwd, process.cwd());
});

test("secure database lint refuses an empty password", () => {
  assert.throws(
    () => spawnSupabaseDatabaseLint(""),
    /database password is required/i,
  );
});
