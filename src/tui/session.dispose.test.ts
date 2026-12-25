import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SessionController } from './session';
import { ScriptedAdapter } from '../model/adapter';

test('TUI SessionController.dispose(): 关闭 harness（external 会话随 Harness.dispose 收口）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tui-dispose-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter([]) });
    let disposed = false;
    (ctrl.runtime.harness as unknown as { dispose: () => Promise<void> }).dispose = async () => {
      disposed = true;
    };
    ctrl.dispose();
    assert.equal(disposed, true, 'TUI dispose 调 harness.dispose（不再只调 mcpClose）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
