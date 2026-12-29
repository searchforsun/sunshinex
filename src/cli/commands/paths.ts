import * as path from 'node:path';
import { userConfigDir } from '../../config/env';
import { userSkillsDir } from '../../config/data-dir';
import { ensureSpecDir, specDir } from '../../config/spec-dir';
import { isDaemonPidAlive, readDaemonDiscovery } from '../../config/daemon-discovery';
import { emitError, emitJson } from './json-out';
import { msg } from '../../i18n';

export async function runPaths(args: string[]): Promise<number> {
  const json = args.includes('--json');
  const bad = args.some((a) => a !== '--json');
  if (bad) return emitError('INVALID_ARG', 'usage: sunshinex paths [--json]', json);
  const configDir = userConfigDir();
  ensureSpecDir();
  const d = readDaemonDiscovery();
  const daemon = d === undefined ? null : { port: d.port, pid: d.pid, source: d.source, alive: isDaemonPidAlive(d.pid) };
  const out = { ok: true, configDir, specDir: specDir(), skillsDir: userSkillsDir(), pluginsDir: path.join(configDir, 'plugins'), daemon };
  if (json) { emitJson(out); return 0; }
  console.log(`${msg('cli.paths.configDir')}: ${configDir}\n${msg('cli.paths.specDir')}: ${out.specDir}\n${msg('cli.paths.daemon')}: ${daemon === null ? 'none' : `${daemon.source} pid ${daemon.pid} port ${daemon.port}`}`);
  return 0;
}
