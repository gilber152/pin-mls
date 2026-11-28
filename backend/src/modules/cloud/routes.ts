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
          iv         BYTEA NOT NULL,
          ciphertext BYTEA NOT NULL,
          size_bytes INTEGER NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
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
        iv: Buffer;
        ciphertext: Buffer;
        size_bytes: number;
        updated_at: Date;
      }>(
        `SELECT version, iv, ciphertext, size_bytes, updated_at
         FROM cloud_vaults
         WHERE pin = $1`,
        [pin],
      );

      if (res.rows.length === 0) {
        return reply.code(200).send({ exists: false });
      }

      const row = res.rows[0];
      return reply.code(200).send({
        exists: true,
        version: row.version,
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
      const upsert = await pool.query<{ updated_at: Date }>(
        `INSERT INTO cloud_vaults (pin, version, iv, ciphertext, size_bytes, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (pin) DO UPDATE SET
           version = EXCLUDED.version,
           iv = EXCLUDED.iv,
           ciphertext = EXCLUDED.ciphertext,
           size_bytes = EXCLUDED.size_bytes,
           updated_at = NOW()
         RETURNING updated_at`,
        [pin, version, iv, ciphertext, ciphertext.length],
      );

      return reply.code(200).send({
        saved: true,
        version,
        sizeBytes: ciphertext.length,
        updatedAtMs: upsert.rows[0].updated_at.getTime(),
      });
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
