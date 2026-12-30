import pg from "pg";
import type { PoolClient, QueryResultRow } from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/church_membership",
});

// A dropped connection (database restart, network blip) is emitted as an 'error'
// event, and Node exits the process on one that nobody listens for. The pool has
// already discarded the connection; the next query opens a new one.
pool.on("error", (err) => console.error("[db] idle connection lost:", err.message));

export async function query<T extends QueryResultRow = any>(text: string, params: any[] = []) {
  const result = await pool.query<T>(text, params);
  return result.rows;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  // The pool's own listener is detached while a client is checked out.
  const onError = (err: Error) => console.error("[db] connection lost during a transaction:", err.message);
  client.on("error", onError);
  let unusable: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    // If the rollback fails too, drop the connection rather than reuse it, and
    // still report the original error.
    await client.query("ROLLBACK").catch((rollbackErr: Error) => {
      unusable = rollbackErr;
    });
    throw err;
  } finally {
    client.off("error", onError);
    client.release(unusable);
  }
}
