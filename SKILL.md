# Web Scraping with Playwright — 实战避坑指南

> 本 Skill 记录了一次完整网页爬取任务的完整思考路径、踩坑实录与解决方案。
> 目标网站：[lovart.ai](https://www.lovart.ai/zh/brand-kit)，一个需要登录的 React SPA。
> 共历时约 3.5 小时，跨越 5 类障碍，最终成功提取完整页面结构。

---

## 什么时候用这个 Skill

- 目标网站是 **SPA（单页应用）**，内容由 JavaScript 动态渲染
- 网站有 **登录墙**，需要继承真实用户的会话状态
- 目标页面使用了 **Cloudflare/WAF** 等防护
- 纯 `curl` / `web_fetch` 失效，需要浏览器级爬取
- 需要**模拟用户真实行为**（点击、滚动、填写表单）

---

## 工作流程概览

```
┌─────────────────────────────────────────────────────────────────┐
│  第1步  网络连通性验证   → curl / curl -sk 确认目标可达          │
│  第2步  分析页面类型     → curl HTML 区分 SSR / SPA             │
│  第3步  确认 IP 状态     → 如果 403/401/SSL 握手失败 → 换 IP     │
│  第4步  尝试绕过防护     → Cloudflare Turnstile → 需要真实浏览器│
│  第5步  提取认证状态     → Cookie / localStorage / 浏览器数据目录│
│  第6步  执行浏览器爬取   → Playwright CDP / launchPersistentContext │
│  第7步  SPA 等待策略     → waitForFunction / 固定等待 / scroll  │
│  第8步  提取并解析内容   → evaluate / 截图 / Network 监控        │
└─────────────────────────────────────────────────────────────────┘
```

---

## 所有踩坑记录

### 坑 1：服务器 IP 被防护 block — SSL 握手被拒

**现象：**
```
LibreSSL SSL_connect: SSL_ERROR_SYSCALL in connection to www.example.com:443
net::ERR_CONNECTION_CLOSED
```

**原因：**
- 目标站用 Cloudflare/CDN，对数据中心/云厂商 IP 做准入控制
- Playwright 无头浏览器的 TLS ClientHello 指纹和真实 Chrome 不同
- 服务器直接在 TCP 层关闭连接（TCP RST），根本到不了 TLS 握手

**诊断命令：**
```bash
# 检查 IP 是否通
curl -sk --max-time 10 "https://target.com/" -o /dev/null -w "%{http_code} %{time_connect}s"

# 用 OpenSSL 手动测试 TLS
openssl s_client -connect target.com:443 -servername target.com </dev/null 2>&1 | head -5
```

**解决方案：**
- 开启**IP 代理**（VPN），切换到住宅 IP 出口
- 开启后重测：`curl -sk --max-time 10 "https://target.com/" -w "%{http_code}"`
- 本地网络可用 ≠ 服务器可访问，**必须验证出口 IP**

---

### 坑 2：Playwright 脚本里 `document is not defined`

**现象：**
```
ReferenceError: document is not defined
  at file:///path/to/script.mjs:20:10
```

**原因：**
- `document`、`window`、`location` 是**浏览器 DOM API**，只能在 `page.evaluate()` 闭包内使用
- 在脚本顶层引用它们 → Node.js 环境中根本不存在
- 常见误写：
```js
// ❌ 错误：document 在顶层被 Node.js 解析
const url = document.url;           // 整个文件还没运行到 page.evaluate!
const title = document.title;

// ✅ 正确：所有 DOM 操作都包在 page.evaluate 里
const info = await p.evaluate(() => ({
  url: location.href,
  title: document.title,
  body: document.body.innerText
}));
```

---

### 坑 3：Cookie 直接读取不到明文（Chrome 加密存储）

**现象：**
```bash
sqlite3 ~/Library/Application\ Support/Google/Chrome/Profile\ 3/Cookies \
  "SELECT value FROM cookies WHERE host_key LIKE '%target%';"
# 返回空字符串或加密 blob
```

**原因：**
- Chrome 60+ 使用 `AES-256-GCM` 加密 Cookie，密钥存在 `~/Library/Application Support/Google/Chrome/Safe Storage`
- 直接 `sqlite3` 读取 `value` 字段永远是空或密文
- `document.cookie` 也无法读取 `httpOnly` 的认证 Cookie

**解决方案（三选一）：**

**方案 A：用 Chrome 调试模式（推荐）**
```bash
# 1. 退出当前 Chrome
# 2. 以调试模式重启 Chrome，指定用户数据目录
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/Library/Application Support/Google/Chrome/Profile 3"

# 3. 手动登录目标网站
# 4. 通过 CDP 连接
curl http://localhost:9222/json/version  # 确认端口可用
```

**方案 B：Playwright 加载 Chrome Profile**
```js
// Playwright 新版需要用 launchPersistentContext
import { chromium } from 'playwright';
const ctx = await chromium.launchPersistentContext(
  '$HOME/Library/Application Support/Google/Chrome/Profile 3',
  { headless: true, args: ['--no-sandbox'] }
);
const p = ctx.pages()[0];
```

**方案 C：导出 localStorage（适用于 Firebase/前后端分离认证）**
```js
// 在已登录的 Chrome Console 里执行
copy(JSON.stringify({
  localStorage: Object.keys(localStorage).map(k => k + ': ' + localStorage.getItem(k)),
  cookies: document.cookie  // 只能拿到非 httpOnly 的 cookie
}, null, 2));
```
> ⚠️ 如果账号启用了 Google OAuth，会话 Cookie 为 `httpOnly`，JS 无法读取，必须用调试模式。

---

### 坑 4：SPA 页面内容不渲染 — `networkidle` 超时

**现象：**
```
page.goto: Timeout 30000ms exceeded.
  waiting until "networkidle"
```

**原因：**
- SPA 有持续的心跳/轮询请求（WebSocket / polling），**永远等不到完全 networkidle**
- 使用 `waitUntil: 'networkidle'` 在 SPA 上必然超时

**解决方案：**
```js
// ❌ 错误：SPA 不适用
await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });

// ✅ 正确：分场景选择等待策略
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
await page.waitForTimeout(8000);  // 给 JS 框架时间初始化

// 或等待特定内容出现
await page.waitForFunction(() =>
  document.body.innerText.includes('关键字')
, { timeout: 30000 }).catch(() => {});

// 或配合滚动触发懒加载
for (let i = 0; i < 15; i++) {
  await page.evaluate(() => window.scrollBy(0, window.innerHeight));
  await page.waitForTimeout(500);
}
```

---

### 坑 5：CDP 连接后 pages 为 0 或内容为空

**现象：**
```js
const b = await chromium.connectOverCDP(wsUrl);
// b.pages() → []  或 pages 存在但 innerText 为空
```

**原因：**
- 用了**单个页面的 CDP URL**（`/devtools/page/xxx`），连上的只是该页面的 DevTools 协议
- 应该用**浏览器级 CDP URL**（`/devtools/browser/xxx`）才能枚举所有页面

**诊断步骤：**
```js
// ✅ 连接浏览器根 DevTools 协议
const b = await chromium.connectOverCDP(
  'ws://localhost:9222/devtools/browser/<uuid>'
);
for (const ctx of b.contexts()) {
  for (const pg of ctx.pages()) {
    console.log(await pg.title());  // 列出所有页面
  }
}

// ❌ 单页面 CDP 只能控制那一个页面，无法枚举
```

---

### 坑 6：shell heredoc 里变量被展开

**现象：**
```bash
cat > script.mjs << SCRIPTEOF
const title = document.title;   // document 被 shell 展开 → 报错
SCRIPTEOF
```

**原因：**
- `<< 'SCRIPTEOF'` 中单引号包裹 heredoc 分隔符时，**不会**展开变量
- 但如果分隔符没有引号 `<< SCRIPTEOF`，Shell 会展开 `$变量` 和 `` `命令` ``
- `document`、`location`、`window` 等被 shell 当作空变量展开

**解决方案：**
```bash
# ✅ 用单引号包裹分隔符，或者
cat > script.mjs << 'SCRIPTEOF'
const info = await p.evaluate(() => document.title);
SCRIPTEOF

# ✅ 或者直接用 write 工具写文件（完全避免 shell）
# 不经过 shell，字符原样写入
```

---

### 坑 7：Google OAuth 登录弹窗挡住页面加载

**现象：**
- 页面一直在 loading spinner，无法进入内容
- CDP 连接到的页面 URL 是 `accounts.google.com/v3/signin/...`

**原因：**
- 用户在 Chrome 中登录了 Google 账号
- 目标站用了 Google OAuth 登录
- Google OAuth 会话过期，触发重新登录弹窗

**诊断：**
```bash
# 通过 CDP 列出所有页面，找到被重定向到 Google 的那个
const allPages = ctx.pages();
for (const pg of allPages) {
  console.log(pg.url());
}
```

**解决方案：**
1. 关闭 Google 登录弹窗标签页
2. 在 Chrome 中完成 Google OAuth 登录
3. 刷新目标页面

---

### 坑 8：Playwright 新版 API 变化

**过时的写法：**
```js
// ❌ 错误
await browser.launch({
  args: ['--user-data-dir=/path/to/chrome']
});
```

**原因：**
Playwright v1.40+ 将 `--user-data-dir` 从 `launch()` 移除了。必须改为：

```js
// ✅ 新版正确写法：launchPersistentContext
const ctx = await chromium.launchPersistentContext(
  '/path/to/Chrome/Profile X',
  { headless: true, args: ['--no-sandbox'] }
);
```

---

## CDP 调试标准流程

当其他方法都失败时，CDP（Chrome DevTools Protocol）是最终武器：

```bash
# 1. 启动 Chrome 调试模式
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/Library/Application Support/Google/Chrome/Profile 3"

# 2. 获取浏览器 WebSocket URL
curl -s http://localhost:9222/json/version | python3 -c \
  "import sys,json; print(json.load(sys.stdin)['webSocketDebuggerUrl'])"

# 3. 用 Playwright 连接
node -e "
import { chromium } from 'playwright';
const b = await chromium.connectOverCDP('ws://localhost:9222/devtools/browser/<uuid>');
const ctx = b.contexts()[0];
const pages = ctx.pages();
for (const pg of pages) console.log(await pg.title(), pg.url());
"
```

---

## 快速检查清单

当爬取失败时，按顺序检查：

- [ ] `curl -sk` 能访问目标站吗？（网络层）
- [ ] 有没有 Cloudflare/Turnstile 挑战？（防护层）
- [ ] `page.goto` 用了 `domcontentloaded` 还是 `networkidle`？（等待策略）
- [ ] `className` 是否 SVG 动画对象？（`String(className).slice()`）
- [ ] `document` 是在 `page.evaluate()` 里面还是外面？（作用域）
- [ ] Chrome Profile 里有没有目标站的认证数据？（Cookie来源）
- [ ] 有没有 Google 登录弹窗在后台挂着？（OAuth）
- [ ] WebSocket URL 用的是 browser 级还是 page 级？（CDP模式）

---

## 关键文件位置（macOS Chrome）

```bash
# Chrome Profiles 目录
~/Library/Application Support/Google/Chrome/

# Cookie 数据库（加密存储）
~/Library/Application Support/Google/Chrome/Profile N/Cookies

# localStorage（可读，明文存储）
~/Library/Application Support/Google/Chrome/Profile N/Local Storage/

# Safe Storage（Cookie 解密密钥，需 macOS Keychain）
~/Library/Application Support/Google/Chrome/Safe Storage
```
