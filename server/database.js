import pg from 'pg';
let pool;
export function database(env = process.env) {
  if (!env.DATABASE_URL) { const error = new Error('Connect the reception database and run db/001-schema.sql.'); error.status = 503; throw error; }
  pool ||= new pg.Pool({ connectionString: env.DATABASE_URL, max: 2, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
  return {
    query: (sql, params) => pool.query(sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
      catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    }
  };
}
