# 潘家小学 2026 冬季比赛在线报名系统

这是一个无需第三方前端框架的在线报名系统。公开页面负责报名，管理员登录后可以查看全部记录、筛选、删除、导出 Excel/JSON、导入旧版备份并打印秩序册。

当前线上入口：

- 报名页面：https://panjia-winter-registration.pages.dev/
- 管理后台：https://panjia-winter-registration.pages.dev/admin

线上版本运行在 Cloudflare Pages + Workers + D1，不依赖本机保持开机。

## 已实现功能

- 报名数据写入服务端 SQLite，不再依赖某个浏览器里的 `localStorage`
- 公开端只能提交报名，不能查看学生名单
- 管理员密码登录，登录会话 12 小时有效
- 服务端事务校验男女人数、长绳角色、双人组人数和重复报名
- 后台实时汇总、项目/年级筛选、姓名搜索、单条删除
- 导出 Excel 可打开的 CSV，以及 JSON 完整备份
- 导入原 HTML 版本导出的 JSON 备份
- 自动生成秩序册，并支持浏览器打印或另存为 PDF
- 桌面和手机自适应

## 本地运行

需要 Node.js 24 或更高版本。

```powershell
Copy-Item .env.example .env
npm start
```

打开：

- 报名页面：`http://localhost:3000`
- 管理后台：`http://localhost:3000/admin`

正式使用前，务必把 `.env` 中的 `ADMIN_PASSWORD` 改成足够长的唯一密码。`.env` 不应上传到公开代码仓库。

## 运行测试

```powershell
npm test
```

## Cloudflare 部署

线上结构：

- Cloudflare Pages 提供固定 `pages.dev` 访问地址和静态页面
- Pages Function 将 `/api/*` 转发至 Worker
- Worker 处理报名、管理员登录、导出和秩序册数据接口
- Cloudflare D1 保存报名数据和管理员会话

部署命令：

```powershell
npm run deploy:worker
npm run deploy:pages
```

首次部署前需要通过 `npx wrangler login` 登录，并对 D1 执行迁移：

```powershell
npx wrangler d1 migrations apply panjia-registration-db --remote
npx wrangler secret put ADMIN_PASSWORD
```

## Docker 部署

服务器需要 Docker。创建 `.env` 并设置 `ADMIN_PASSWORD` 后运行：

```powershell
docker compose up -d --build
```

`data/` 会作为持久化目录挂载到容器内。更新程序时保留该目录，报名数据不会丢失。正式上线还应配置 HTTPS 反向代理，或直接使用支持 Docker 持久磁盘的云平台。

## Render 部署

仓库根目录提供了 `render.yaml`。在 Render 中连接代码仓库后：

1. 按 `render.yaml` 创建 Blueprint。
2. 在环境变量中把 `ADMIN_PASSWORD` 设置为自己的强密码。
3. 确认持久磁盘挂载在 `/var/data`。
4. 部署后使用 `/admin` 进入后台。

Render 的免费实例通常没有持久磁盘；为了报名数据不会因重新部署或休眠丢失，应使用带持久磁盘的实例，或将 SQLite 换成托管数据库。

## 临时公网分享

在本机启动服务后，可以通过 Cloudflare 临时隧道提供公网网址：Windows 可先下载 `cloudflared-windows-amd64.exe`，保存为 `.tools/cloudflared.exe`，然后运行：

```powershell
.\.tools\cloudflared.exe tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:3000
```

终端会输出一个 `https://...trycloudflare.com` 地址。临时隧道要求运行服务的电脑保持开机和联网，重连后网址可能变化，因此不适合作为长期正式上线方案。

## 本机自动看护

当前电脑已安装登录启动项。登录 Windows 后，`scripts/watchdog.ps1` 会自动：

- 检查报名服务，异常时重新启动
- 检查公网隧道，失效时自动申请新地址
- 把最新报名入口和管理后台地址写入桌面的 `潘家小学报名系统网址.txt`

使用前请确认该电脑保持开机、联网，且 Windows 用户保持登录。Cloudflare 免费快速隧道仍可能被限流；看护程序会继续重试并更新桌面上的网址文件。

## 数据说明

- 在线数据库路径由 `DB_PATH` 控制，默认是 `./data/registrations.db`
- 设置 `DATABASE_URL` 后会自动改用 PostgreSQL，适合无持久磁盘的免费 Web 实例
- 所有人数上限都在服务端最终校验，即使多人同时提交也不会突破名额
- 建议每天在后台执行一次 JSON 备份，尤其不要只依赖单台服务器
- 原文件 `2026潘家小学冬季比赛报名系统 (2).html` 保留作为旧版参考

## 免费部署限制

Render 免费 Web 服务会在 15 分钟无访问后休眠，且没有持久磁盘。使用免费方案时必须同时配置 PostgreSQL，不能继续使用 SQLite。免费 PostgreSQL 通常有 30 天有效期，到期前需要在后台导出 JSON 备份并迁移数据。
