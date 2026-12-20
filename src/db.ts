import pg from "pg";
import { config } from "./config";

export const pool = config.databaseUrl
  ? new pg.Pool({ connectionString: config.databaseUrl, ssl: config.databaseUrl.includes("localhost") ? undefined : { rejectUnauthorized: false }, max: 5 })
  : null;

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) {
  if (!pool) throw new Error("DATABASE_URL no está configurada.");
  return pool.query<T>(sql, params);
}
