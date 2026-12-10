import { spawn } from 'node:child_process';

const projectRoot = new URL('../', import.meta.url);

async function canReach(baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(700) });
    return response.ok;
  } catch {
    return false;
  }
}

export async function withTestServer(run) {
  const configured = process.env.BASE_URL;
  const baseUrl = configured || `http://127.0.0.1:${Number(process.env.TEST_PORT || 10001)}`;
  let child = null;

  if (!(await canReach(baseUrl))) {
    const port = new URL(baseUrl).port || '10001';
    child = spawn(process.execPath, ['server.js'], {
      cwd: projectRoot,
      env: { ...process.env, PORT: port, HOST: '127.0.0.1' },
      stdio: 'ignore'
    });
    const deadline = Date.now() + 8000;
    while (!(await canReach(baseUrl))) {
      if (child.exitCode !== null) throw new Error(`test server exited with code ${child.exitCode}`);
      if (Date.now() > deadline) throw new Error(`test server did not start at ${baseUrl}`);
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  }

  try {
    return await run(baseUrl);
  } finally {
    if (child && child.exitCode === null) child.kill('SIGTERM');
  }
}
