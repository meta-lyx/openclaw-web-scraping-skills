#!/usr/bin/env bash
# ============================================================
# 网络连通性快速检查
# 用法: bash scripts/00-network-check.sh https://target.com
# ============================================================
TARGET="${1:-https://www.lovart.ai}"

echo "=== 网络连通性检查: $TARGET ==="

# 1. 基础 HTTP 检查
CODE=$(curl -sk -o /dev/null -w "%{http_code}" --max-time 10 "$TARGET" 2>/dev/null)
echo "HTTP 状态码: $CODE"

# 2. SSL 握手检查
SSL=$(echo | openssl s_client -connect "${TARGET#https://}" -servername "${TARGET#https://}" 2>/dev/null | head -3)
echo "SSL 握手: $SSL"

# 3. DNS 解析
IP=$(dig +short "${TARGET#https://}" | head -1)
echo "解析 IP: $IP"

# 4. TLS 版本
TLS=$(curl -sk --max-time 10 -v "$TARGET" 2>&1 | grep -i "ssl connection" | head -1)
echo "TLS: $TLS"

if [ "$CODE" = "200" ] || [ "$CODE" = "301" ] || [ "$CODE" = "302" ]; then
  echo "✅ 网络层 OK，可以继续"
else
  echo "❌ 网络不通，检查: 1) IP 是否被 block  2) VPN  3) SSL 握手"
fi
