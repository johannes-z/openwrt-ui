import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { writeBackup } from './backup.ts';
import { hardware } from './hardware.ts';
import { Runtime } from './runtime.ts';
import { mtdBlock } from './system.ts';
import { cgiExec, dispatch, list, sessionCanWrite } from './ubus.ts';
import { UciStore } from './uci-store.ts';

const HW = hardware();
// The default profile keeps the original paths so existing mock state survives.
const suffix = HW.id === 'flint2' ? '' : `-${HW.id}`;
const ROOT = join(import.meta.dirname, `.state${suffix}`);
const CONFIG_DIR = join(ROOT, 'config');
const SEED_DIR = join(import.meta.dirname, `seed${suffix}`);

interface RpcRequest {
  id: number;
  method: string;
  // "list" carries object names instead.
  params: [string, string, string, Record<string, unknown>];
}

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, data: unknown) {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

export function mockUbus(): Plugin {
  return {
    name: 'mock-ubus',
    configureServer(server) {
      if (!UciStore.exists(CONFIG_DIR)) {
        mkdirSync(CONFIG_DIR, { recursive: true });
        cpSync(SEED_DIR, CONFIG_DIR, { recursive: true });
      }
      const uci = new UciStore(CONFIG_DIR, (configs) => {
        console.log(`[mock] applied: ${configs.join(', ')} -> ${CONFIG_DIR}`);
        rt.onApply(configs);
      });
      const rt = new Runtime(ROOT, (name) => uci.live(name), HW);
      // Uploaded files (firmware, backups) stay in memory like /tmp on the router.
      const uploads = new Map<string, Buffer>();
      const ctx = { uci, rt, uploads };
      console.log(
        `[mock] ubus mock active (${HW.model}), configs in ${CONFIG_DIR}. Login: root with empty password (until changed).`,
      );

      server.middlewares.use('/ubus', (req, res, next) => {
        if (req.method !== 'POST') return next();
        void (async () => {
          const raw = JSON.parse((await body(req)).toString()) as RpcRequest | RpcRequest[];
          const reqs = Array.isArray(raw) ? raw : [raw];
          const replies = await Promise.all(
            reqs.map(async (r) => {
              if (r.method === 'list') return { jsonrpc: '2.0', id: r.id, result: list(r.params, rt) };
              const [sid, object, method, args] = r.params;
              const result = await dispatch(sid, object, method, args ?? {}, ctx);
              return Array.isArray(result)
                ? { jsonrpc: '2.0', id: r.id, result }
                : { jsonrpc: '2.0', id: r.id, ...result };
            }),
          );
          json(res, Array.isArray(raw) ? replies : replies[0]);
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });

      server.middlewares.use('/cgi-bin/cgi-backup', (req, res, next) => {
        if (req.method !== 'POST') return next();
        void (async () => {
          const sid = new URLSearchParams((await body(req)).toString()).get('sessionid') ?? '';
          if (!sessionCanWrite(sid)) {
            res.statusCode = 403;
            return res.end('Access to backup denied');
          }
          const files = readdirSync(CONFIG_DIR).map((f): [string, Buffer] => [
            `etc/config/${f}`,
            readFileSync(join(CONFIG_DIR, f)),
          ]);
          res.setHeader('Content-Type', 'application/x-targz');
          res.setHeader('Content-Disposition', 'attachment; filename="backup-mock.tar.gz"');
          res.end(writeBackup(files));
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });

      server.middlewares.use('/cgi-bin/cgi-exec', (req, res, next) => {
        if (req.method !== 'POST') return next();
        void (async () => {
          const form = new URLSearchParams((await body(req)).toString());
          const stdout = await cgiExec(
            form.get('sessionid') ?? '',
            form.get('command') ?? '',
            form.get('stderr') === '1',
            ctx,
          );
          if (stdout === undefined) {
            res.statusCode = 403;
            return res.end('Access to command denied by ACL');
          }
          res.setHeader('Content-Type', 'application/octet-stream');
          res.end(stdout);
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });

      // Only raw flash partitions are simulated; other paths answer 404.
      server.middlewares.use('/cgi-bin/cgi-download', (req, res, next) => {
        if (req.method !== 'POST') return next();
        void (async () => {
          const form = new URLSearchParams((await body(req)).toString());
          if (!sessionCanWrite(form.get('sessionid') ?? '')) {
            res.statusCode = 403;
            return res.end('Access to path denied by ACL');
          }
          const data = mtdBlock(form.get('path') ?? '', rt);
          if (!data) {
            res.statusCode = 404;
            return res.end('No such file or directory');
          }
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Disposition', `attachment; filename="${form.get('filename') ?? 'download.bin'}"`);
          res.end(data);
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });

      server.middlewares.use('/cgi-bin/cgi-upload', (req, res, next) => {
        if (req.method !== 'POST') return next();
        void (async () => {
          const buf = await body(req);
          const form = await new Request('http://mock/', {
            method: 'POST',
            headers: { 'content-type': req.headers['content-type'] ?? '' },
            body: new Uint8Array(buf),
          }).formData();
          const file = form.get('filedata');
          const filename = form.get('filename');
          const sid = form.get('sessionid');
          // cgi-io answers failures with HTTP 200 and a JSON failure description.
          if (typeof sid !== 'string' || !sessionCanWrite(sid))
            return json(res, { message: 'Upload permission denied', failure: [13, 'Permission denied'] });
          if (!(file instanceof Blob) || typeof filename !== 'string') {
            res.statusCode = 400;
            return res.end('filename and filedata are required');
          }
          const data = Buffer.from(await file.arrayBuffer());
          uploads.set(filename, data);
          json(res, {
            size: file.size,
            checksum: createHash('md5').update(data).digest('hex'),
            sha256sum: createHash('sha256').update(data).digest('hex'),
          });
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });
    },
  };
}
