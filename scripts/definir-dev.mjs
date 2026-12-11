#!/usr/bin/env node
/**
 * Define QUAL conta é a Dev (modo Dev do painel) e troca a senha dela.
 *
 * - A conta indicada vira a única Dev: qualquer outra perde o modo Dev.
 * - A senha vem do ambiente e só é gravada como hash Argon2id. Nunca coloque
 *   a senha no código nem em arquivo versionado.
 * - As sessões abertas da conta Dev e de quem perdeu o modo Dev são
 *   encerradas (precisam entrar de novo).
 *
 *   DEV_CONTA="AlejandroTi" DEV_PASSWORD='...' npm run dev:definir
 *
 * DEV_CONTA aceita o usuário, o e-mail ou o nome completo da conta, que
 * precisa já existir como administrador. DEV_PASSWORD é opcional: sem ela,
 * só o modo Dev muda e a senha atual continua.
 */
import pg from 'pg';
import { hash } from '@node-rs/argon2';

const MIN_PASSWORD = 12;

const conta = (process.env.DEV_CONTA ?? '').trim();
const senha = process.env.DEV_PASSWORD ?? '';

if (!conta) {
  console.error('Defina DEV_CONTA com o usuário, e-mail ou nome da conta que será a Dev.');
  process.exit(1);
}
if (senha && senha.length < MIN_PASSWORD) {
  console.error(`DEV_PASSWORD curta demais: o mínimo é ${MIN_PASSWORD} caracteres.`);
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL não definida.');
  process.exit(1);
}

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: (process.env.DATABASE_SSL ?? 'true') === 'true' ? { rejectUnauthorized: false } : false
});

await client.connect();
try {
  await client.query('BEGIN');

  const encontrados = await client.query(
    `SELECT id, username, email, full_name, role
       FROM users
      WHERE deleted_at IS NULL
        AND (lower(username) = lower($1) OR lower(email) = lower($1) OR lower(full_name) = lower($1))`,
    [conta]
  );
  if (encontrados.rowCount === 0) {
    throw new Error(`Nenhuma conta ativa com usuário, e-mail ou nome "${conta}".`);
  }
  if (encontrados.rowCount > 1) {
    const lista = encontrados.rows.map((u) => `${u.username ?? '-'} <${u.email}>`).join(', ');
    throw new Error(`Mais de uma conta corresponde a "${conta}": ${lista}. Use o usuário ou o e-mail.`);
  }
  const alvo = encontrados.rows[0];
  if (alvo.role !== 'ADMIN') {
    throw new Error(`A conta ${alvo.email} não é administrador. Promova antes com npm run promote:admin.`);
  }

  // Tira o modo Dev de todas as outras contas (o índice único só admite uma).
  const removidos = await client.query(
    `UPDATE users SET is_dev = false, updated_at = now()
      WHERE is_dev AND id <> $1
      RETURNING id, username, email`,
    [alvo.id]
  );

  const passwordHash = senha ? await hash(senha) : null;
  await client.query(
    `UPDATE users
        SET is_dev = true,
            status = 'ACTIVE',
            password_hash = COALESCE($2, password_hash),
            updated_at = now()
      WHERE id = $1`,
    [alvo.id, passwordHash]
  );

  const encerrar = [...removidos.rows.map((u) => u.id), ...(passwordHash ? [alvo.id] : [])];
  if (encerrar.length) {
    await client.query(
      `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'PASSWORD_RESET'
        WHERE revoked_at IS NULL AND user_id = ANY($1::uuid[])`,
      [encerrar]
    );
  }

  await client.query('COMMIT');

  console.log(`Conta Dev: ${alvo.username ?? alvo.full_name} <${alvo.email}>`);
  if (passwordHash) console.log('Senha da conta Dev trocada; sessões abertas encerradas.');
  for (const u of removidos.rows) console.log(`Modo Dev removido de: ${u.username ?? '-'} <${u.email}>`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
