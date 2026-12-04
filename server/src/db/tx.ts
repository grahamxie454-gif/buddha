import type pg from 'pg';

export type TxClient = pg.PoolClient;

/** 在單一交易內執行；任何例外都回滾後再丟出。所有後台寫入與其 audit_log 都走這裡（同一交易）。 */
export async function withTx<T>(
  pool: Pick<pg.Pool, 'connect'>,
  fn: (db: TxClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch((e: unknown) => {
      broken = e instanceof Error ? e : new Error(String(e));
    });
    throw err;
  } finally {
    client.release(broken); // 回滾失敗：連線狀態不明，交給連線池丟棄
  }
}
