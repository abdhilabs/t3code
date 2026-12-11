import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE docs_repo (
    project_id TEXT PRIMARY KEY NOT NULL,
    remote_url TEXT,
    last_sync TEXT
  )`;
});
