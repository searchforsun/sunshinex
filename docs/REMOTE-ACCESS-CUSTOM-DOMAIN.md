# Sunshinex 固定域名远程访问配置指南

> 面向最终用户的一次性配置教程（约 15 分钟）。配置完成后，手机远程访问的链接**永久固定**——
> 重启电脑、重启应用都不用重新扫码。
>
> 不想配域名？什么都不用做：Sunshinex 默认就走临时链接（点「开启远程访问」即得随机地址），
> 本指南全部步骤都是可选的高级配置。

## 前提

| 项目 | 说明 |
| --- | --- |
| Sunshinex 版本 | 2026-12-02 之后打包的安装包（含「自定义域名隧道」高级配置面） |
| 自己的域名 | 任意注册商购买均可（`.com` 等常规后缀即可；走 Cloudflare 隧道不需要备案） |
| Cloudflare 账号 | 免费套餐即可，[dash.cloudflare.com](https://dash.cloudflare.com) 注册 |

配置模型一句话：**域名是每台机器自己的私有配置**——你自己申请域名、自己建 Cloudflare 隧道，
把两个参数贴进 Sunshinex 即可；应用开发者不经手任何人的域名与账号，配置只存在你自己的电脑上。

## 第一步：域名托管到 Cloudflare（一次性，约 10 分钟）

已在 Cloudflare 购买的域名跳过本步。

1. 打开 [dash.cloudflare.com](https://dash.cloudflare.com) 注册/登录；
2. 「添加域名（Add a domain）」→ 填你的域名 → 选 **Free 免费计划**；
3. Cloudflare 给你两个 NS 地址（形如 `xxx.ns.cloudflare.com`），回到你买域名的平台，
   把「DNS 服务器 / DNS Nameservers」改成这两个；
4. 等激活邮件（几分钟到几小时，状态变「Active」即可）。

> 域名在阿里云/腾讯云等国内注册商购买需要先完成实名认证；NS 切到 Cloudflare 后流量走
> Cloudflare 海外节点，无需 ICP 备案。

## 第二步：建隧道，拿 Token（约 3 分钟）

1. Cloudflare 控制台左侧 → **Zero Trust**（首次进入会让你起团队名，随便填，选 Free 计划）；
2. 左侧 **Networks → Tunnels → Create a tunnel** → 选 **Cloudflared**；
3. 隧道名字随意（如 `sunshinex`）→ **Save tunnel**；
4. 「Install and run a connector」页选 **Windows** → **复制页面给的整条安装命令**
   （含 `eyJ…` 长串的那行），先放到记事本备用——这就是 Token，下一步直接整条粘贴。

## 第三步：把你的域名路由到本机（Add route → Published application）

建好隧道后进入隧道详情页，点右上角 **+ Add route**，路由类型选
**Published application**（把本机应用通过公网域名发布出去），在「Add published application」表单里填：

| 字段 | 填写 |
| --- | --- |
| Subdomain | 自己起（如 `agent`） |
| Domain | 下拉选你的域名 → 下方 Full hostname 显示完整域名 `agent.你的域名` |
| Path | 留空 |
| Service URL | `http://localhost:57677`（**带 `http://` 前缀**，端口按本机实际值，见下方「查端口」） |

填完点 **Add route**。

### 查本机端口

**最简单：弹窗里直接看。** Sunshinex「远程访问」弹窗 →「自定义域名隧道」高级配置面里有一行
「**本机服务地址**：`localhost:57677`」——第三步的 Service URL 就填 `http://` + 这串（如
`http://localhost:57677`）。

兜底方式（弹窗不可用时）：打开文件（记事本即可）：

```
C:\Users\<你的用户名>\AppData\Roaming\sunshinex-shell\daemon-port.json
```

里面的 `"port":57677` 就是端口数字。（该端口在正常使用中保持不变；仅当被其他软件占用时才会变化——变了就回到 Cloudflare 后台把 URL 里的端口改一下即可。）

## 第四步：在 Sunshinex 里贴配置（约 1 分钟）

1. 桌面端打开「远程访问」弹窗（左侧菜单底部的手机图标）；
2. 左列底部「**自定义域名隧道**」框：
   - **隧道主机名**：`phone.你的域名`（第三步配的那个）
   - **Token**：把第二步复制的**整条安装命令**原样粘贴（应用会自动提取其中的 `eyJ…` token，
     也可以只粘贴 token 本身）
   - 点「**保存**」；
3. 点「**刷新链接**」（隧道还没开启就先点「开启远程访问」）；
4. 弹窗里的二维码和链接变成 `https://phone.你的域名/c?tk=…`——**这个地址从此固定不变**。

状态徽标显示「**命名隧道**」即生效；显示「临时链接」说明未配置或已清空。

## 日常使用

- 手机浏览器打开该链接（首次可扫码，之后存书签 / 添加到主屏幕）；
- 重启电脑、重启 Sunshinex 都**不需要重新扫码**——地址与票据均保持；
- 只有主动点「刷新链接」（作废旧票据、旧设备全部下线）才需要重新扫一次；
- 想换回临时链接：把「自定义域名隧道」两栏全部清空再点「保存」即可。

## 多设备 / 多人使用

- **一台机器一条隧道、一个子域名**：第二台机器重复本指南全部步骤，子域名起不同的名字
  （`agent` / `tom` / `alice` …）；Cloudflare 会强制域名唯一，想撞也撞不上；
- **隧道名**只是后台标签，可重复，无实际影响；
- **不要把同一个 Token 装到多台机器**——同一隧道多连接器会被 Cloudflare 随机分发请求，
  表现为链接时好时坏；Token 是机器的身份，一机一份；
- 设备退役：后台删除旧隧道（域名路由随之释放），新机器复用同一个子域名即可，手机收藏的
  地址不用改，只需重扫一次新票据。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 保存提示 `tunnel token required` | Token 栏只贴了域名或粘贴不完整——整条安装命令重新复制粘贴 |
| 保存提示 `invalid hostname` | 主机名格式不对（检查是否混入了 `https://`、路径或多余字符——有 scheme 也能识别，但形状非法会被拒） |
| 开启后一直「正在建立链接…」 | 检查第三步的 URL 端口是否与本机 `daemon-port.json` 一致；Cloudflare 后台该隧道连接器状态是否「HEALTHY」 |
| 手机打开提示「链接已失效」 | 票据被「刷新链接」轮换过——重新扫码/取新链接 |
| 想换域名 | Cloudflare 后台隧道详情页 + Add route 加新 Published application + 弹窗里改主机名保存 → 刷新链接 |
