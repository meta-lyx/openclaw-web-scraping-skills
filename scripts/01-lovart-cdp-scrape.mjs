/**
 * 通过 CDP 连接 Chrome 并爬取登录态页面（完整版）
 * 
 * 使用前提：
 *   1. Chrome 已以 --remote-debugging-port=9222 启动
 *   2. 目标页面已在 Chrome 中打开并登录
 * 
 * 用法（放在 skills/lovart-scraper/ 目录下运行）：
 *   node scripts/01-cdp-scrape.mjs
 */

import { chromium } from 'playwright';

// ─── 配置区 ───────────────────────────────────────────────
const BROWSER_WS = 'ws://localhost:9222/devtools/browser/<替换为实际UUID>';
const OUTPUT = '/Users/pix-nb-00343/scrape-result.json';
// ──────────────────────────────────────────────────────────

async function scrape() {
  // 1. 连接浏览器（用 browser 级 WS URL，可枚举所有页面）
  const browser = await chromium.connectOverCDP(BROWSER_WS);
  const ctx = browser.contexts()[0];

  // 2. 找到目标页面
  const targetPages = ctx.pages().filter(pg =>
    pg.url().includes('target-domain') // 替换为实际域名
  );

  if (targetPages.length === 0) {
    console.log('未找到目标页面，列出所有页面：');
    for (const pg of ctx.pages()) {
      console.log(' -', await pg.title(), '|', pg.url());
    }
    await browser.disconnect();
    return;
  }

  console.log(`找到 ${targetPages.length} 个目标页面`);
  const page = targetPages[0];
  console.log('当前页面:', page.url());

  // 3. 等待 Vue/React 渲染完成
  try {
    await page.waitForFunction(() => document.body.innerText.length > 200, {
      timeout: 20000
    });
    console.log('✅ 内容加载完成');
  } catch (e) {
    console.log('⚠ 超时，强制停止加载继续抓取');
    await page.evaluate(() => window.stop());
    await page.waitForTimeout(3000);
  }

  // 4. 滚动触发懒加载
  for (let i = 0; i < 15; i++) {
    await page.evaluate(() => window.scrollBy(0, window.innerHeight));
    await page.waitForTimeout(500);
  }

  // 5. 提取数据
  const data = await page.evaluate(() => {
    // 去掉脚本和样式标签
    document.querySelectorAll('script,style').forEach(el => el.remove());
    
    const toArr = (sel) =>
      [...document.querySelectorAll(sel)].map(el => ({
        text: el.innerText?.trim().slice(0, 100) || '',
        href: el.tagName === 'A' ? el.href : '',
        role: el.getAttribute('role') || '',
        cls: String(el.className || '').split(' ').slice(0, 3).join(' ')
      }));

    return {
      url: location.href,
      title: document.title,
      headings: toArr('h1,h2,h3,h4').filter(h => h.text),
      buttons: toArr('button,[role="button"]').filter(b => b.text),
      links: toArr('a[href]').filter(l => l.href),
      inputs: [...document.querySelectorAll('input,textarea,select')].map(el => ({
        type: el.type || el.tagName,
        placeholder: el.placeholder || '',
        name: el.name || ''
      })),
      body: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 15000),
      html: document.body.innerHTML.slice(0, 50000)  // 截取前 50KB
    };
  });

  // 6. 保存结果
  const fs = await import('fs');
  fs.writeFileSync(OUTPUT, JSON.stringify(data, null, 2));
  console.log(`Done! 保存到 ${OUTPUT}`);
  console.log('内容长度：', data.body.length, '字符');

  await browser.disconnect();
}

scrape().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
