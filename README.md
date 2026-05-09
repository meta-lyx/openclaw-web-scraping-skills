# OpenClaw Web Scraping Skills

> Playwright 网页爬取实战经验与避坑指南，附真实案例完整记录。

## 📖 文档结构

```
├── SKILL.md                          # 核心 Skill 文档（主要阅读入口）
├── docs/
│   └── 01-lovart-case-study.md       # 完整案例复盘（3.5小时踩坑全记录）
├── scripts/
│   ├── 00-network-check.sh           # 网络连通性快速检查脚本
│   └── 01-lovart-cdp-scrape.mjs      # CDP 连接爬取模板（新版 Playwright）
└── README.md                         # 本文件
```

## 🚀 快速开始

### 网络诊断（第0步）

```bash
bash scripts/00-network-check.sh https://target-site.com
```

### 用 Chrome 调试模式爬取登录页

1. 以调试模式启动 Chrome：
```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/Library/Application Support/Google/Chrome/Profile 3"
```

2. 获取 CDP WebSocket URL：
```bash
curl -s http://localhost:9222/json/version \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['webSocketDebuggerUrl'])"
```

3. 替换脚本中的 `BROWSER_WS` 并运行：
```bash
node scripts/01-lovart-cdp-scrape.mjs
```

## 🎯 适用场景

- ✅ SPA（React/Vue）动态内容页面
- ✅ 需要登录才能访问的页面
- ✅ Cloudflare/WAF 防护站点
- ✅ 内容由懒加载驱动的长页面
- ❌ 纯静态页面（直接用 `curl` 即可，无需 Playwright）
- ❌ 需要验证码交互（图形验证码/OAuth 完整登录流程）

## 📝 核心原则

1. **先诊断网络层，再上浏览器** — `curl -sk` 永远是最快的第一步
2. **最小权限爬取** — 能用 `curl` + HTML 解析器解决就不用 Playwright
3. **继承真实会话** — 加载 Chrome Profile 比导出 Cookie 更可靠
4. **SPA 用 `domcontentloaded`** — `networkidle` 在 SPA 上永远超时
5. **document 在 evaluate 里** — 永远不要在顶层引用 DOM API

## 📄 License

MIT License — 可自由使用、修改、分发
