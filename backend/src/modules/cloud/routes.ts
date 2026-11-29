import type { FastifyInstance } from 'fastify';
import { pool } from '../../infra/db.js';

const MAX_CLOUD_VAULT_BYTES = 5 * 1024 * 1024; // 5 MiB cifrado
let tableReadyPromise: Promise<void> | null = null;

export async function ensureCloudVaultsTable(): Promise<void> {
  if (!tableReadyPromise) {
    tableReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS cloud_vaults (
          pin        TEXT PRIMARY KEY,
          version    INTEGER NOT NULL DEFAULT 1,
          revision   BIGINT NOT NULL DEFAULT 1,
          iv         BYTEA NOT NULL,
          ciphertext BYTEA NOT NULL,
          size_bytes INTEGER NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(
        `ALTER TABLE cloud_vaults ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 1;`,
      );
    })().catch((err) => {
      tableReadyPromise = null;
      throw err;
    });
  }
  await tableReadyPromise;
}

interface PutCloudVaultBody {
  ivB64?: unknown;
  ciphertextB64?: unknown;
  version?: unknown;
  expectedRevision?: unknown;
}

export async function registerCloudVaultRoutes(fastify: FastifyInstance): Promise<void> {
  await ensureCloudVaultsTable().catch((err) => {
    fastify.log.warn({ err }, 'No se pudo inicializar cloud_vaults al arrancar');
  });

  fastify.get(
    '/v1/cloud-vault',
    { preHandler: [fastify.verifyJwt] },
    async (req, reply) => {
      const pin = req.auth!.pin;
      await ensureCloudVaultsTable();

      const res = await pool.query<{
        version: number;
        revision: string;
        iv: Buffer;
        ciphertext: Buffer;
        size_bytes: number;
        updated_at: Date;
      }>(
        `SELECT version, revision, iv, ciphertext, size_bytes, updated_at
         FROM cloud_vaults
         WHERE pin = $1`,
        [pin],
      );

      if (res.rows.length === 0) {
        return reply.code(200).send({ exists: false, revision: 0 });
      }

      const row = res.rows[0];
      return reply.code(200).send({
        exists: true,
        version: row.version,
        revision: Number(row.revision),
        ivB64: row.iv.toString('base64'),
        ciphertextB64: row.ciphertext.toString('base64'),
        sizeBytes: row.size_bytes,
        updatedAtMs: row.updated_at.getTime(),
      });
    },
  );

  fastify.put<{ Body: PutCloudVaultBody }>(
    '/v1/cloud-vault',
    { preHandler: [fastify.verifyJwt] },
    async (req, reply) => {
      const pin = req.auth!.pin;
      const b = req.body;

      if (typeof b?.ivB64 !== 'string' || typeof b?.ciphertextB64 !== 'string') {
        return reply.code(400).send({ error: 'INVALID_CLOUD_VAULT_PAYLOAD' });
      }

      const iv = Buffer.from(b.ivB64, 'base64');
      const ciphertext = Buffer.from(b.ciphertextB64, 'base64');
      const version =
        typeof b.version === 'number' && Number.isInteger(b.version) && b.version >= 1 ? b.version : 1;
      const expectedRevision =
        typeof b.expectedRevision === 'number' &&
        Number.isSafeInteger(b.expectedRevision) &&
        b.expectedRevision >= 0
          ? b.expectedRevision
          : null;

      if (iv.length !== 12) {
        return reply.code(400).send({ error: 'INVALID_IV_LENGTH' });
      }
      if (ciphertext.length === 0 || ciphertext.length > MAX_CLOUD_VAULT_BYTES) {
        return reply.code(400).send({
          error: 'INVALID_CLOUD_VAULT_SIZE',
          maxBytes: MAX_CLOUD_VAULT_BYTES,
        });
      }

      await ensureCloudVaultsTable();
      const pgClient = await pool.connect();
      try {
        await pgClient.query('BEGIN');
        const current = await pgClient.query<{ revision: string }>(
          `SELECT revision FROM cloud_vaults WHERE pin = $1 FOR UPDATE`,
          [pin],
        );

        const currentRev = current.rows.length > 0 ? Number(current.rows[0].revision) : 0;
        if (expectedRevision !== null && currentRev !== expectedRevision) {
          await pgClient.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CLOUD_VAULT_CONFLICT',
            currentRevision: currentRev,
          });
        }

        const nextRev = currentRev + 1;
        const upsert = await pgClient.query<{ updated_at: Date }>(
          `INSERT INTO cloud_vaults (pin, version, revision, iv, ciphertext, size_bytes, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, NOW())
           ON CONFLICT (pin) DO UPDATE SET
             version = EXCLUDED.version,
             revision = EXCLUDED.revision,
             iv = EXCLUDED.iv,
             ciphertext = EXCLUDED.ciphertext,
             size_bytes = EXCLUDED.size_bytes,
             updated_at = NOW()
           RETURNING updated_at`,
          [pin, version, nextRev, iv, ciphertext, ciphertext.length],
        );

        await pgClient.query('COMMIT');
        return reply.code(200).send({
          saved: true,
          version,
          revision: nextRev,
          sizeBytes: ciphertext.length,
          updatedAtMs: upsert.rows[0].updated_at.getTime(),
        });
      } catch (err) {
        await pgClient.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        pgClient.release();
      }
    },
  );

  fastify.delete(
    '/v1/cloud-vault',
    { preHandler: [fastify.verifyJwt] },
    async (req, reply) => {
      const pin = req.auth!.pin;
      await ensureCloudVaultsTable();
      await pool.query(`DELETE FROM cloud_vaults WHERE pin = $1`, [pin]);
      return reply.code(200).send({ deleted: true });
    },
  );
}
