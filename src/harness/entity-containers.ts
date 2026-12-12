import { channelsContainerDir, projectsRoot, sunxContainerDir, sunxGroupsDir } from '../config/data-dir';
import { entityContainersLine } from './prompts/shared';

/** 实体数据容器事实行装配单点：四根运行时解析（容器根随环境可自定义），行文由
 *  entityContainersLine 纯函数单点承载——reactor 稳定段与 harness 装配根两消费点同源零漂移 */
export function entityContainersLineAssembled(): string {
  return entityContainersLine(projectsRoot(), sunxContainerDir(), channelsContainerDir(), sunxGroupsDir());
}
