# 3 分钟让 AI 帮你对接新网站（极简教程）

整个流程只需要 **4 步**：装工具 → 填 Key → 连上手机 App → 发网址。全程复制粘贴，不用懂代码。

```text
电脑装好 Pi + 填好 DeepSeek Key
          │
          ▼
手机打开 App 的 MCP → 点「一键复制 AI 接入提示词」→ 粘贴发给 Pi
          │
          ▼
直接发网址给 Pi → 等它自动做好并装进手机里 ✅
```

---

## 第 1 步：安装 Pi

打开电脑终端（Windows 按 `Win` 搜 **PowerShell**；Mac 按 `Command + 空格` 搜 **终端**），复制对应的一行命令回车：

- **Windows（PowerShell）**
  ```powershell
  powershell -c "irm https://pi.dev/install.ps1 | iex"
  ```
- **macOS / Linux（终端）**
  ```bash
  curl -fsSL https://pi.dev/install.sh | sh
  ```

装完**关掉终端重新打开一个**，输入下面这行验证（看到版本号就成功了）：

```bash
pi --version
```

> 小贴士：如果上面下载太慢，也可以先装 **Node.js（22.19 以上版本）**，再运行：
> `npm install -g --ignore-scripts @earendil-works/pi-coding-agent`

---

## 第 2 步：接入 DeepSeek（DS）

1. 先去 DeepSeek 开放平台（`platform.deepseek.com`）注册账号 → 左侧 **API keys** → 创建一个 Key 并复制下来（`sk-` 开头的一串字符）。
   > 充几块钱就够对接很多网站了，记得**不要把 Key 发给别人**。
2. 在终端里输入 `pi` 回车启动工具。
3. 在输入框里输入：
   ```text
   /login
   ```
4. 用上下方向键选中 **DeepSeek**，回车，粘贴你的 `sk-...` Key 回车。
5. （可选）输入 `/model` 可以确认或切换要用的 DeepSeek 模型。

---

## 第 3 步：安装 Skills 和 MCP（最省心做法）

先把 **手机和电脑连到同一个 Wi-Fi**（如果用电脑版 App，跳过连 Wi-Fi 这一步）。

1. 打开手机 App → **设置 → MCP**（也可以进 **扩展调试工作台 → 点右上角 `MCP`**）。
2. 如果是手机连电脑：打开 **「允许局域网访问」**。
3. 点击 **「启动」**（看到状态变成 `运行中 :18642`）。
4. 点击 **「一键复制 AI 接入提示词（MCP + Skill）」**。
5. **回到电脑上的 Pi，直接把复制的内容粘贴发送出去。**

AI 会自己帮你完成两件事：
- 加载规则源开发技能（`tintok-provider`）
- 连接你手机里的 MCP 地址，并自动测试连通性

看到它回复「已连通、已就绪」就搞定了！

<details>
<summary>如果 AI 没能自动装上，点这里用手动 2 步完成</summary>

1. 关掉或新开一个终端，把 `<手机IP>` 换成 App 面板里显示的 IP（比如 `192.168.1.8`）：
   ```bash
   pi mcp add tintok --url http://<手机IP>:18642/mcp
   pi mcp list
   ```
   看到 `tintok` 显示已连接即可；如果 Pi 正开着，在 Pi 里输入 `/reload` 刷新。
2. 技能文件夹下载或克隆自 `https://github.com/lelandmitchellx/market/tree/master/skills/tintok-provider`，放到电脑用户目录的 `~/.agents/skills/tintok-provider/`（Windows 是 `C:\Users\你的用户名\.agents\skills\tintok-provider\`），在 Pi 里输入 `/reload` 就会自动识别；也可以直接在对话框里输入 `/skill:tintok-provider` 强制启用。

</details>

---

## 第 4 步：发一句话，对接你要看的网站

在 Pi 对话框里直接发网址就行，抄下面任意一句模板：

**最简版：**
```text
/skill:tintok-provider 帮我对接这个网站：https://你要对接的网址/
```

**有特殊要求时（比如站点有广告、只想看某类内容）：**
```text
/skill:tintok-provider 帮我对接这个网站：https://你要对接的网址/
注意这个网站列表里有广告条目，帮我过滤掉。完成后直接安装到我手机里测试。
```

**等它干完活后：**
- 过程中如果网站弹了**人机验证（Cloudflare）**，手机 App 上会自动弹出验证页，**手指点一下过盾**，然后跟 AI 说「过了，继续」。
- 完成后，直接回手机 App 的扩展列表，切到新出现的 **`xxx (dev)`** 源就能开看！

---

## 常见问题

| 现象 | 怎么办 |
|---|---|
| Pi 连不上手机 MCP | ① 确认手机和电脑在**同一 Wi-Fi** ② 确认 App 里 **「允许局域网访问」** 已打开 ③ 切到 App 前台保持亮屏别被系统杀后台 ④ 检查电脑防火墙或改用手机热点试试 |
| 不小心关掉了 Pi，下次怎么继续？ | 重新打开终端输入 `pi --continue` 就能接着聊 |
| 怎么检查 MCP 和技能有没有装好？ | 在 Pi 里输入 `/mcp` 看连接状态；输入 `/skill:` 看下拉里有没有 `tintok-provider` |
| 对接完搜不到 / 播不了怎么办？ | 直接把现象告诉 Pi，比如：「搜索没结果」「点播放转圈报错，帮我修一下并重新热装测试」 |
| 下次换新网站还要重装一遍吗？ | **不用！** 第 1~3 步只需要做一次，以后打开 App 的 MCP → 打开 `pi` → 直接发新网址就行 |
