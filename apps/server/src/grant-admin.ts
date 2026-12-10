import { createDatabaseClient } from '@platform/database';
import { authContact } from './auth-contact.js';
import { developmentAccountId } from './development-account.js';

async function grantAdmin() {
  const identifier = process.argv[2]?.trim();
  if (!identifier) throw new Error('Usage: npm run admin:grant -- <registered email or phone>');
  const contact = authContact({ channel: identifier.includes('@') ? 'email' : 'phone', identifier });
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Missing DATABASE_URL');
  const db = createDatabaseClient(connectionString);
  try {
    await db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: contact.channel === 'email' ? { email: contact.value } : { phone: contact.value },
        select: { id: true, role: { select: { key: true } } },
      });
      if (!user) throw new Error('Register this account before granting the admin role.');
      if (user.role.key === 'super_admin') return;
      if (user.id === developmentAccountId) throw new Error('Grant administrator access to a registered account instead of the bundled demo account.');
      const role = await tx.role.upsert({ where: { key: 'admin' }, update: {}, create: { key: 'admin', name: '管理员' } });
      await tx.user.update({ where: { id: user.id }, data: { roleId: role.id } });
    });
    console.log('Administrator role granted.');
  } finally {
    await db.$disconnect();
  }
}

void grantAdmin().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not grant administrator role');
  process.exitCode = 1;
});
