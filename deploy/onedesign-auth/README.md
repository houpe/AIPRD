# onedesign-auth

oneDesign 桌面端的钉钉登录鉴权服务，部署在 `https://onedesign.ztocc.work`。
只做登录换 token 与会话校验，不保存任何项目数据。

## 环境变量

- `DINGTALK_CLIENT_ID`：钉钉应用 Client ID（原 AppKey）
- `DINGTALK_CLIENT_SECRET`：钉钉应用 Client Secret
- `AUTH_TOKEN_SECRET`：会话 token 的 HMAC 密钥（部署时随机生成，例如 `openssl rand -hex 32`）
- `PUBLIC_URL`：默认 `https://onedesign.ztocc.work`
- `PORT`：默认 `8787`

钉钉应用后台需要配置回调地址：`https://onedesign.ztocc.work/auth/dingtalk/callback`。

## 接口

- `GET /auth/dingtalk/start?state=<desktopState>`：302 到钉钉授权页
- `GET /auth/dingtalk/callback`：换 token、取用户信息、跳回 `opendesign://auth/callback?token=&state=`
- `GET /auth/me`：`Authorization: Bearer <token>`，返回 `{ user, expiresAt }`
- `GET /health`

## 部署（C 服务器）

```bash
ssh root@43.142.62.70
mkdir -p /opt/onedesign-auth
# 同步 server.mjs / Dockerfile 到 /opt/onedesign-auth，写入 /opt/onedesign-auth/.env
cd /opt/onedesign-auth
docker build -t onedesign-auth .
docker rm -f onedesign-auth 2>/dev/null || true
docker run -d --name onedesign-auth --network shared_edge --restart unless-stopped \
  --env-file /opt/onedesign-auth/.env onedesign-auth
```

Caddy（`/opt/caddy/Caddyfile`）加站点块后：

```bash
docker exec caddy caddy reload --config /etc/caddy/Caddyfile
```

```caddyfile
onedesign.ztocc.work {
	encode gzip zstd
	reverse_proxy onedesign-auth:8787
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		-Server
	}
	log {
		output stdout
		format console
	}
}
```
