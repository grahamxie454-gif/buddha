import pg from 'pg';

export function createPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  // 閒置連線出錯（例如資料庫重啟）不應讓程序崩潰；下次取用時會重連
  pool.on('error', (err) => {
    console.error('資料庫連線池錯誤：', err.message);
  });
  return pool;
}
