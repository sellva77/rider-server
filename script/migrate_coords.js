import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config();
const pool = new pg.Pool({
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || '5432'),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
});
(async () => {
    try {
        await pool.query(`ALTER TABLE ride_sessions ADD COLUMN IF NOT EXISTS start_lat DECIMAL(10,8)`);
        await pool.query(`ALTER TABLE ride_sessions ADD COLUMN IF NOT EXISTS start_lon DECIMAL(11,8)`);
        await pool.query(`ALTER TABLE ride_sessions ADD COLUMN IF NOT EXISTS dest_lat DECIMAL(10,8)`);
        await pool.query(`ALTER TABLE ride_sessions ADD COLUMN IF NOT EXISTS dest_lon DECIMAL(11,8)`);
        console.log('✅ Migration done: added coordinate columns');
    } catch (err) {
        console.error('❌ Migration failed:', err.message);
    } finally {
        await pool.end();
    }
})();
