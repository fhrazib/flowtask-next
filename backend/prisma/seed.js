/**
 * seed.js — Database Seeder
 * ==========================
 * Creates the default user + a default Area so tool calls have a valid userId.
 * Run: node prisma/seed.js
 *
 * DEFAULT_USER_ID must match .env → DEFAULT_USER_ID=user_default
 */

import { PrismaClient } from '@prisma/client';
import 'dotenv/config';

const prisma = new PrismaClient();

async function main() {
  const userId = process.env.DEFAULT_USER_ID || 'user_default';

  // Upsert user — safe to run multiple times
  const user = await prisma.user.upsert({
    where: { id: userId },
    update: {},
    create: {
      id: userId,
      email: 'dev@flowtask.local',
      name: 'Dev User',
    },
  });
  console.log(`✅ User ready: ${user.id} (${user.email})`);

  // Seed default areas
  const areas = [
    { name: 'Work',     color: '#7c6aff' },
    { name: 'Personal', color: '#22d3ee' },
    { name: 'Learning', color: '#f59e0b' },
  ];

  for (const area of areas) {
    const existing = await prisma.area.findFirst({ where: { name: area.name, userId } });
    if (!existing) {
      await prisma.area.create({ data: { ...area, userId } });
      console.log(`✅ Area created: ${area.name}`);
    } else {
      console.log(`⏭️  Area exists: ${area.name}`);
    }
  }

  console.log('\n🌱 Seed complete. You can now use DEFAULT_USER_ID in tool calls.');
}

main()
  .catch(e => { console.error('❌ Seed failed:', e); process.exit(1); })
  .finally(() => prisma.$disconnect());