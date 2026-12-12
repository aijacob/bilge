// dotenv is not in package.json (planted missing dependency).
import 'dotenv/config';

console.log('seeding', process.env.DATABASE_URL || 'nothing');
