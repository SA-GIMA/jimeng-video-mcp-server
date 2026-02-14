#!/usr/bin/env node

/**
 * 即梦 API 连通性测试脚本
 *
 * 用法:
 *   VOLC_ACCESS_KEY_ID=xxx VOLC_SECRET_ACCESS_KEY=xxx node dist/test-connection.js
 *
 * 它会依次测试：
 *   1. DNS 解析 visual.volcengineapi.com
 *   2. TCP 连接 443 端口
 *   3. HTTPS 请求（带签名）
 */

import dns from "node:dns/promises";
import net from "node:net";
import https from "node:https";
import { signRequest } from "./signer.js";

const API_HOST = "visual.volcengineapi.com";
const AK = process.env.VOLC_ACCESS_KEY_ID ?? "";
const SK = process.env.VOLC_SECRET_ACCESS_KEY ?? "";

async function testDNS(): Promise<string[]> {
  console.log("\n[1/3] DNS 解析 visual.volcengineapi.com ...");
  try {
    const addrs = await dns.resolve4(API_HOST);
    console.log(`  ✅ 解析成功: ${addrs.join(", ")}`);
    return addrs;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`  ❌ DNS 解析失败: ${msg}`);
    console.log("  → 可能原因: 不在中国大陆网络 / DNS 被污染 / 无网络");
    console.log("  → 建议: 检查是否需要 VPN 或代理来访问火山引擎");
    return [];
  }
}

async function testTCP(ip: string): Promise<boolean> {
  console.log(`\n[2/3] TCP 连接 ${ip}:443 ...`);
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: ip, port: 443, timeout: 5000 });
    socket.on("connect", () => {
      console.log("  ✅ TCP 连接成功");
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      console.log("  ❌ TCP 连接超时(5s)");
      console.log("  → 可能原因: 防火墙拦截 / 网络不通");
      socket.destroy();
      resolve(false);
    });
    socket.on("error", (err) => {
      console.log(`  ❌ TCP 连接失败: ${err.message}`);
      resolve(false);
    });
  });
}

async function testHTTPS(): Promise<void> {
  console.log("\n[3/3] HTTPS 签名请求测试 ...");

  if (!AK || !SK) {
    console.log("  ⚠️  未设置 VOLC_ACCESS_KEY_ID / VOLC_SECRET_ACCESS_KEY，跳过签名测试");
    console.log("  → 只测试基础 HTTPS 连通性");
  }

  const body = JSON.stringify({
    req_key: "jimeng_t2i_v40",
    prompt: "test",
    force_single: true,
  });

  const url = new URL(
    "https://visual.volcengineapi.com/?Action=CVSync2AsyncSubmitTask&Version=2022-08-31"
  );

  let headers: Record<string, string>;

  if (AK && SK) {
    headers = signRequest({
      method: "POST",
      url,
      body,
      accessKeyId: AK,
      secretAccessKey: SK,
      region: "cn-north-1",
      service: "cv",
    });
  } else {
    headers = {
      "Content-Type": "application/json",
      Host: API_HOST,
    };
  }

  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: API_HOST,
        port: 443,
        path: "/?Action=CVSync2AsyncSubmitTask&Version=2022-08-31",
        method: "POST",
        headers: {
          ...headers,
          "Content-Length": Buffer.byteLength(body).toString(),
        },
        timeout: 15000,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          console.log(`  HTTP 状态码: ${res.statusCode}`);
          try {
            const json = JSON.parse(data);
            console.log(`  API 返回 code: ${json.code}, message: ${json.message}`);
            if (json.code === 10000) {
              console.log("  ✅ API 调用成功！签名和网络均正常");
            } else if (json.code === 100014 || json.code === 100004) {
              console.log("  ❌ 签名/鉴权失败 — 请检查 AccessKey 是否正确");
            } else if (json.code >= 50411 && json.code <= 50413) {
              console.log("  ✅ 网络和签名正常（内容审核未通过属于正常测试结果）");
            } else {
              console.log(`  ⚠️  API 返回了非成功码，但网络和签名可能是通的`);
            }
            console.log(`  完整响应: ${data.slice(0, 500)}`);
          } catch {
            console.log(`  ⚠️  返回非 JSON: ${data.slice(0, 200)}`);
          }
          resolve();
        });
      }
    );

    req.on("timeout", () => {
      console.log("  ❌ HTTPS 请求超时(15s)");
      req.destroy();
      resolve();
    });

    req.on("error", (err) => {
      console.log(`  ❌ HTTPS 请求失败: ${err.message}`);
      if (err.message.includes("ENOTFOUND")) {
        console.log("  → DNS 未解析到该域名");
      } else if (err.message.includes("ECONNREFUSED")) {
        console.log("  → 连接被拒绝");
      } else if (err.message.includes("ETIMEDOUT") || err.message.includes("ENETUNREACH")) {
        console.log("  → 网络不可达，可能需要中国大陆网络环境");
      }
      resolve();
    });

    req.write(body);
    req.end();
  });
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log("  即梦 4.0 API 连通性诊断工具");
  console.log("========================================");
  console.log(`  Node.js 版本: ${process.version}`);
  console.log(`  原生 fetch: ${typeof globalThis.fetch === "function" ? "✅ 可用" : "❌ 不可用 (需要 Node ≥ 18)"}`);
  console.log(`  AccessKeyID: ${AK ? AK.slice(0, 8) + "..." : "(未设置)"}`);

  const ips = await testDNS();
  if (ips.length > 0) {
    await testTCP(ips[0]);
  }
  await testHTTPS();

  console.log("\n========================================");
  console.log("  诊断完成");
  console.log("========================================");
}

main().catch(console.error);
