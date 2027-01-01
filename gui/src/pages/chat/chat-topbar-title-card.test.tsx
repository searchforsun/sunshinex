import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { TitleMetaCard } from './chat-topbar-title-card';

setLanguage('zh');

/** 远程配置镜像新鲜度徽标（D135⑥ staleness 上屏,推荐案=会话信息卡徽标+检出一次性 notice）:
 *  仅劣态（incomplete/unavailable）出徽标行,明细走原生 title;ok/unpulled 不出（零回归锚）。 */

function renderCard(meta: Record<string, unknown>): void {
  render(
    <TitleMetaCard
      pos={{ x: 10, y: 10 }}
      label="demo 会话"
      meta={meta as Parameters<typeof TitleMetaCard>[0]['meta']}
      isChannelChat={false}
      onEnter={() => undefined}
      onLeave={() => undefined}
    />,
  );
}

describe('TitleMetaCard 远程配置镜像新鲜度徽标(D135⑥)', () => {
  it('unavailable:徽标行在场+失败原因入原生 title', () => {
    renderCard({ rootPath: 'ssh://h1/home/u/proj', mirrorState: 'unavailable', mirrorDetail: 'Permission denied' });
    expect(screen.getByText('配置镜像不可用')).not.toBeNull();
    const row = screen.getByText('配置镜像不可用').closest('.sx-sess-card-row');
    expect(row).not.toBeNull();
    expect(row!.getAttribute('title')).toBe('Permission denied');
  });

  it('incomplete:徽标行在场+跳档清单入原生 title', () => {
    renderCard({ rootPath: 'ssh://h1/home/u/proj', mirrorState: 'incomplete', mirrorDetail: '.sunshinex/skills/big/SKILL.md (>524288B skipped)' });
    expect(screen.getByText('配置镜像不完整')).not.toBeNull();
    const row = screen.getByText('配置镜像不完整').closest('.sx-sess-card-row');
    expect(row!.getAttribute('title')).toContain('SKILL.md');
  });

  it('ok/unpulled(meta 无镜像字段):徽标不出(现行语义零回归锚)', () => {
    renderCard({ rootPath: 'ssh://h1/home/u/proj', hostName: 'dev-box' });
    expect(screen.queryByText('配置镜像不可用')).toBeNull();
    expect(screen.queryByText('配置镜像不完整')).toBeNull();
  });

  it('本地 root(非远程段):徽标逻辑同样不现(徽标行只在 remote 段内)', () => {
    renderCard({ rootPath: 'D:/w/proj', mirrorState: 'unavailable', mirrorDetail: 'Permission denied' });
    // 本地 root 无 remote 段——但 mirrorState 字段若被误置仍不该出卡外行
    expect(screen.queryByText('配置镜像不可用')).toBeNull();
  });
});
