import { build, preview } from 'vite';
import { getPlatformProxy } from 'wrangler';
import { randomUUID } from 'node:crypto';
import { migrate } from '../helpers/database.mjs';
import { visitorEnv } from '../helpers/visitor.mjs';
import { hashAdminPassword } from '../../src/admin-password.ts';
import app from '../../src/index.ts';

const platform = await getPlatformProxy({ persist: false });
const env = {
  ...visitorEnv(platform),
  ADMIN_PASSWORD_HASH: await hashAdminPassword('browser-local-test-only'),
  ADMIN_SESSION_SECRET: randomUUID(),
};
await migrate(env.DB);
await env.DB.prepare("INSERT INTO courses(id,name,department,category) VALUES(1,'测试代数','数学院','major')").run();
// Serve compiled clients on loopback only. Never touch the development database.
for (const [mode, port] of [['production', 41918], ['local-d1', 41917]]) {
  const config = {
    root: 'web',
    mode,
    logLevel: 'error',
    build: { outDir: '../tmp/browser-' + mode, emptyOutDir: true },
  };
  await build(config);
  await preview({
    ...config,
    preview: { host: '127.0.0.1', port, strictPort: true },
    plugins: [{
      name: 'temporary-worker',
      configurePreviewServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (!req.url.startsWith('/api/')) return next();
          try {
            const body = [];
            for await (const chunk of req) body.push(chunk);
            const response = await app.request('http://127.0.0.1:' + port + req.url, {
              method: req.method, headers: req.headers,
              body: body.length ? Buffer.concat(body) : undefined,
            }, env);
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(Buffer.from(await response.arrayBuffer()));
          } catch (error) { next(error); }
        });
      },
    }],
  });
}
