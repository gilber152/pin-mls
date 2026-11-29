import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { pool } from '../../infra/db.js';
import { cmdRedis } from '../../infra/redis.js';
import { enqueueDelayedPush } from '../../infra/push/queue.js';
import { notifyGroupMembersWebPush } from '../../infra/push/webPushService.js';
import { deviceChannel, presenceKey } from '../ws/presence.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;
const DISPATCH_INTERVAL_MS = 15_000;
const MAX_PENDING_PER_PIN = 30;
const MAX_SCHEDULED_CIPHERTEXT_BYTES = 128 * 1024;
const CLEANUP_INTERVAL_MS = 30 * 60 * 1000;
let lastScheduledCleanupAtMs = 0;

let tableReadyPromise: Promise<void> | null = null;
let dispatcherTimer: NodeJS.Timeout | null = null;
let dispatcherRunning = false;

function decodeGroupId32Flex(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  for (const enc of ['base64', 'base64url'] as const) {
    try {
      const buf = Buffer.from(trimmed, enc);
      if (buf.length === 32) return buf;
    } catch {
      // Probar siguiente codificación
    }
  }
  return null;
}

export async function ensureScheduledMessagesTable(): Promise<void> {
  if (!tableReadyPromise) {
    tableReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS scheduled_messages (
          id               TEXT PRIMARY KEY,
          group_id         BYTEA NOT NULL,
          sender_device_id TEXT NOT NULL,
          sender_pin       TEXT NOT NULL,
          client_msg_id    TEXT NOT NULL,
          epoch            INTEGER NOT NULL,
          ciphertext       BYTEA NOT NULL,
          silent           BOOLEAN NOT NULL DEFAULT FALSE,
          deliver_at       TIMESTAMPTZ NOT NULL,
          status           TEXT NOT NULL DEFAULT 'pending',
          sent_group_seq   BIGINT,
          created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(
        `CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled_messages (status, deliver_at);`,
      );
      await pool.query(
        `CREATE INDEX IF NOT EXISTS idx_scheduled_sender ON scheduled_messages (sender_device_id, status);`,
      );
    })().catch((err) => {
      tableReadyPromise = null;
      throw err;
    });
  }
  await tableReadyPromise;
}

async function fanoutScheduledDelivery(
  groupId: Buffer,
  senderDeviceId: string,
  senderPin: string,
  groupSeq: number,
  epoch: number,
  silent: boolean,
): Promise<void> {
  const { rows } = await pool.query<{ device_id: string }>(
    `SELECT device_id FROM group_members WHERE group_id = $1`,
    [groupId],
  );
  const groupIdB64 = groupId.toString('base64');
  const payloadStr = JSON.stringify({
    type: 'mls_event',
    group_id: groupIdB64,
    group_seq: groupSeq,
    msg_type: 'application',
    epoch,
  });

  for (const r of rows) {
    const online = (await cmdRedis.exists(presenceKey(r.device_id))) === 1;
    if (online) {
      await cmdRedis.spublish(deviceChannel(r.device_id), payloadStr);
    }
    if (r.device_id !== senderDeviceId) {
      await enqueueDelayedPush(
        { deviceId: r.device_id, kind: 'sync', groupIdB64, minGroupSeq: groupSeq },
        online ? 6000 : 1000,
      );
    }
  }

  void notifyGroupMembersWebPush(groupId, senderDeviceId, senderPin, groupIdB64, { silent });
}

interface DueScheduledRow {
  id: string;
  group_id: Buffer;
  sender_device_id: string;
  sender_pin: string;
  client_msg_id: string;
  epoch: number;
  ciphertext: Buffer;
  silent: boolean;
}

async function processDueScheduledMessages(): Promise<void> {
  if (dispatcherRunning) return;
  dispatcherRunning = true;

  try {
    await ensureScheduledMessagesTable();
    const nowCleanup = Date.now();
    if (nowCleanup - lastScheduledCleanupAtMs >= CLEANUP_INTERVAL_MS) {
      lastScheduledCleanupAtMs = nowCleanup;
      await pool.query(
        `DELETE FROM scheduled_messages
         WHERE (status IN ('sent', 'failed') AND deliver_at < NOW() - INTERVAL '24 hours')
            OR (status = 'epoch_stale' AND deliver_at < NOW() - INTERVAL '7 days')`,
      ).catch(() => undefined);
    }
    const dueRes = await pool.query<DueScheduledRow>(
      `SELECT id, group_id, sender_device_id, sender_pin, client_msg_id, epoch, ciphertext, silent
       FROM scheduled_messages
       WHERE status = 'pending' AND deliver_at <= NOW()
       ORDER BY deliver_at ASC
       LIMIT 20`,
    );

    for (const row of dueRes.rows) {
      const pgClient = await pool.connect();
      let deliveredSeq = 0;

      try {
        await pgClient.query('BEGIN');

        const lockRes = await pgClient.query<{ status: string }>(
          `SELECT status FROM scheduled_messages WHERE id = $1 FOR UPDATE SKIP LOCKED`,
          [row.id],
        );
        if (lockRes.rows.length === 0 || lockRes.rows[0].status !== 'pending') {
          await pgClient.query('ROLLBACK');
          continue;
        }

        const memCheck = await pgClient.query(
          `SELECT 1 FROM group_members WHERE group_id = $1 AND device_id::text = $2`,
          [row.group_id, row.sender_device_id],
        );
        if (memCheck.rows.length === 0) {
          await pgClient.query(`UPDATE scheduled_messages SET status = 'failed' WHERE id = $1`, [row.id]);
          await pgClient.query('COMMIT');
          continue;
        }

        const grpRes = await pgClient.query<{ current_epoch: string; last_seq: string }>(
          `SELECT current_epoch, last_seq FROM mls_groups WHERE group_id = $1 FOR UPDATE`,
          [row.group_id],
        );
        if (grpRes.rows.length === 0) {
          await pgClient.query(`UPDATE scheduled_messages SET status = 'failed' WHERE id = $1`, [row.id]);
          await pgClient.query('COMMIT');
          continue;
        }

        const currentEpoch = Number(grpRes.rows[0].current_epoch);
        const lastSeq = Number(grpRes.rows[0].last_seq);

        if (row.epoch > currentEpoch || row.epoch + 1 < currentEpoch) {
          await pgClient.query(
            `UPDATE scheduled_messages SET status = 'epoch_stale' WHERE id = $1`,
            [row.id],
          );
          await pgClient.query('COMMIT');
          continue;
        }

        const existing = await pgClient.query<{ group_seq: string }>(
          `SELECT group_seq FROM mls_envelopes
           WHERE group_id = $1 AND sender_device_id = $2 AND client_msg_id = $3`,
          [row.group_id, row.sender_device_id, row.client_msg_id.toLowerCase()],
        );

        if (existing.rows.length > 0) {
          deliveredSeq = Number(existing.rows[0].group_seq);
        } else {
          deliveredSeq = lastSeq + 1;
          const nowSec = Math.floor(Date.now() / 1000);
          await pgClient.query(`UPDATE mls_groups SET last_seq = $2 WHERE group_id = $1`, [
            row.group_id,
            deliveredSeq,
          ]);
          await pgClient.query(
            `INSERT INTO mls_envelopes (
               group_id, group_seq, msg_type, epoch, sender_device_id, client_msg_id, ciphertext, server_timestamp
             ) VALUES ($1, $2, 'application', $3, $4, $5, $6, $7)`,
            [
              row.group_id,
              deliveredSeq,
              row.epoch,
              row.sender_device_id,
              row.client_msg_id.toLowerCase(),
              row.ciphertext,
              nowSec,
            ],
          );
        }

        await pgClient.query(
          `UPDATE scheduled_messages SET status = 'sent', sent_group_seq = $2 WHERE id = $1`,
          [row.id, deliveredSeq],
        );
        await pgClient.query('COMMIT');
      } catch (err) {
        await pgClient.query('ROLLBACK').catch(() => undefined);
        console.warn('[scheduled] Error despachando mensaje', row.id, (err as Error).message);
        continue;
      } finally {
        pgClient.release();
      }

      if (deliveredSeq > 0) {
        await fanoutScheduledDelivery(
          row.group_id,
          row.sender_device_id,
          row.sender_pin,
          deliveredSeq,
          row.epoch,
          row.silent,
        ).catch((err) => {
          console.warn('[scheduled] Error en fanout:', (err as Error).message);
        });
      }
    }
  } catch (err) {
    console.warn('[scheduled] Error en ciclo de despacho:', (err as Error).message);
  } finally {
    dispatcherRunning = false;
  }
}

interface CreateScheduledBody {
  groupIdB64?: unknown;
  epoch?: unknown;
  clientMsgId?: unknown;
  ciphertext?: unknown;
  deliverAtMs?: unknown;
  silent?: unknown;
}

export async function registerScheduledRoutes(fastify: FastifyInstance): Promise<void> {
  await ensureScheduledMessagesTable().catch((err) => {
    fastify.log.warn({ err }, 'No se pudo inicializar scheduled_messages al arrancar');
  });

  if (!dispatcherTimer) {
    dispatcherTimer = setInterval(() => {
      void processDueScheduledMessages();
    }, DISPATCH_INTERVAL_MS);
    if (typeof dispatcherTimer.unref === 'function') {
      dispatcherTimer.unref();
    }
  }

  fastify.addHook('onClose', async () => {
    if (dispatcherTimer) {
      clearInterval(dispatcherTimer);
      dispatcherTimer = null;
    }
  });

  fastify.post<{ Body: CreateScheduledBody }>(
    '/v1/scheduled',
    { preHandler: [fastify.verifyJwt] },
    async (req, reply) => {
      const senderDeviceId = req.auth!.deviceId!;
      const senderPin = req.auth!.pin;
      const b = req.body;

      if (
        typeof b?.groupIdB64 !== 'string' ||
        typeof b?.epoch !== 'number' ||
        !Number.isSafeInteger(b.epoch) ||
        b.epoch < 0 ||
        typeof b?.clientMsgId !== 'string' ||
        !UUID_RE.test(b.clientMsgId) ||
        typeof b?.ciphertext !== 'string' ||
        typeof b?.deliverAtMs !== 'number' ||
        !Number.isFinite(b.deliverAtMs)
      ) {
        return reply.code(400).send({ error: 'INVALID_SCHEDULED_PAYLOAD' });
      }

      const groupId = decodeGroupId32Flex(b.groupIdB64);
      if (!groupId) return reply.code(400).send({ error: 'INVALID_GROUP_ID' });

      const nowMs = Date.now();
      if (b.deliverAtMs < nowMs + 15_000 || b.deliverAtMs > nowMs + MAX_SCHEDULE_AHEAD_MS) {
        return reply.code(400).send({ error: 'INVALID_DELIVER_AT' });
      }

      const ct = Buffer.from(b.ciphertext, 'base64');
      if (ct.length === 0 || ct.length > MAX_SCHEDULED_CIPHERTEXT_BYTES) {
        return reply.code(400).send({ error: 'INVALID_CIPHERTEXT_SIZE' });
      }

      const memCheck = await pool.query(
        `SELECT 1 FROM group_members WHERE group_id = $1 AND device_id::text = $2`,
        [groupId, senderDeviceId],
      );
      if (memCheck.rows.length === 0) {
        return reply.code(403).send({ error: 'NOT_A_GROUP_MEMBER' });
      }

      const id = randomUUID();
      const deliverAtIso = new Date(b.deliverAtMs).toISOString();
      const silent = b.silent === true;

      await ensureScheduledMessagesTable();
      const pendingCountRes = await pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM scheduled_messages WHERE sender_pin = $1 AND status = 'pending'`,
        [senderPin],
      );
      if ((pendingCountRes.rows[0]?.cnt ?? 0) >= MAX_PENDING_PER_PIN) {
        return reply.code(429).send({
          error: 'SCHEDULED_LIMIT_REACHED',
          maxPending: MAX_PENDING_PER_PIN,
        });
      }
      await pool.query(
        `INSERT INTO scheduled_messages (
           id, group_id, sender_device_id, sender_pin, client_msg_id, epoch, ciphertext, silent, deliver_at, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending')`,
        [
          id,
          groupId,
          senderDeviceId,
          senderPin,
          b.clientMsgId.toLowerCase(),
          b.epoch,
          ct,
          silent,
          deliverAtIso,
        ],
      );

      return reply.code(201).send({
        id,
        deliverAtMs: b.deliverAtMs,
        silent,
        status: 'pending',
      });
    },
  );

  fastify.get<{ Querystring: { groupIdB64?: string } }>(
    '/v1/scheduled',
    { preHandler: [fastify.verifyJwt] },
    async (req, reply) => {
      const senderDeviceId = req.auth!.deviceId!;
      await ensureScheduledMessagesTable();

      const rawGid = typeof req.query?.groupIdB64 === 'string' ? req.query.groupIdB64 : '';
      const groupId = rawGid ? decodeGroupId32Flex(rawGid) : null;

      const res = groupId
        ? await pool.query<{
            id: string;
            group_id: Buffer;
            client_msg_id: string;
            silent: boolean;
            deliver_at: Date;
            status: string;
          }>(
            `SELECT id, group_id, client_msg_id, silent, deliver_at, status
             FROM scheduled_messages
             WHERE sender_device_id = $1 AND group_id = $2 AND status IN ('pending', 'epoch_stale')
             ORDER BY deliver_at ASC
             LIMIT 50`,
            [senderDeviceId, groupId],
          )
        : await pool.query<{
            id: string;
            group_id: Buffer;
            client_msg_id: string;
            silent: boolean;
            deliver_at: Date;
            status: string;
          }>(
            `SELECT id, group_id, client_msg_id, silent, deliver_at, status
             FROM scheduled_messages
             WHERE sender_device_id = $1 AND status IN ('pending', 'epoch_stale')
             ORDER BY deliver_at ASC
             LIMIT 50`,
            [senderDeviceId],
          );

      return reply.code(200).send({
        items: res.rows.map((r) => ({
          id: r.id,
          groupIdB64: r.group_id.toString('base64'),
          clientMsgId: r.client_msg_id,
          silent: r.silent,
          deliverAtMs: r.deliver_at.getTime(),
          status: r.status,
        })),
      });
    },
  );

  fastify.delete<{ Params: { id: string } }>(
    '/v1/scheduled/:id',
    { preHandler: [fastify.verifyJwt] },
    async (req, reply) => {
      const senderDeviceId = req.auth!.deviceId!;
      const id = (req.params.id ?? '').trim().toLowerCase();
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'INVALID_SCHEDULED_ID' });

      await ensureScheduledMessagesTable();
      const delRes = await pool.query(
        `DELETE FROM scheduled_messages
         WHERE id = $1 AND sender_device_id = $2 AND status IN ('pending', 'epoch_stale')
         RETURNING id`,
        [id, senderDeviceId],
      );
      if (delRes.rows.length === 0) {
        return reply.code(404).send({ error: 'SCHEDULED_NOT_FOUND' });
      }
      return reply.code(200).send({ cancelled: true });
    },
  );
}
