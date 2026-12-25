# ScholarOS 手机端开发交接与 API 手册

适用范围为 iOS、Android 学生 App 和家长只读视图。接口基线为 `codex/ui-2` 的 0009 迁移版本。手机端界面为建议设计，API 按网站代码描述。

> **先跑通一件事**　用网站已有的测试账号在手机登录，读到网页上的课程，新增一份作业，再到网页刷新并修改状态，手机刷新后应看到同一条作业。整个流程只用一套 ScholarOS 服务和同一个账号。

[联调地址](#connect) · [架构与互通](#sync) · [页面与功能](#screens) · [扁平化 UI](#ui) · [API 手册](#api) · [联调脚本](#smoke) · [交付与验收](#accept)

<a id="connect"></a>

## 1. 后端在哪，怎么连

**网站与 API 同进程，默认 HTTP 端口为 3000，接口前缀为 `/api`。** 当前开发机配置为 `APP_URL=http://localhost:3000`，采用本地 PostgreSQL。App 只连 Next.js，不直连数据库、Supabase 管理接口或 AI 服务商。

| 使用场景 | App 的 API_BASE_URL | 备注 |
|---|---|---|
| 在这台 Mac 上调接口 | `http://127.0.0.1:3000/api` | 网页入口为 `http://localhost:3000`。同一客户端从登录到退出固定一个主机名 |
| iOS Simulator | `http://127.0.0.1:3000/api` | 与运行网站的 Mac 同机。连不上时改用局域网地址 |
| Android Studio 默认模拟器 | `http://10.0.2.2:3000/api` | [Android 模拟器的宿主机别名](https://developer.android.com/studio/run/emulator-networking-address) |
| 同一 Wi-Fi 的 iPhone / Android 真机 | **`http://192.168.1.189:3000/api`** | 编写文档时这台 Mac 的局域网 IP，可能变化。手机上的 localhost 指手机自身 |
| 异地测试或发布 | `https://<网站真实域名>/api` | 域名待部署方提供。沿用网站同一环境的账号、存储和数据库 |

### 启动与检查

在仓库根目录执行。团队已有开发站运行时，直接复用该进程。

```bash
node --version                       # 项目要求 >= 22.16
npm run dev -- --port 3000           # 首次运行会检查依赖、数据库和迁移
```

另开一个终端检查。开发脚本使用 `--port` 显式指定端口，否则依次读取 `OSSD_DEV_PORT`、`PORT`，最后用 3000。以启动日志为准，变更端口后同步调整 App 配置。

```bash
ipconfig getifaddr en0              # macOS，Wi-Fi 不在 en0 时查看系统设置中的网络详情
lsof -nP -iTCP:3000 -sTCP:LISTEN
curl -i http://127.0.0.1:3000/api/state
curl -i http://192.168.1.189:3000/api/state
```

1. 未登录时返回 **401** 和 `{"error":"Sign in to continue."}` 就说明已打通 API。再用手机浏览器打开同一地址检查，浏览器和 App 的登录态通常彼此独立。
2. 如果服务只监听 127.0.0.1，先停止该进程。数据库已启动且迁移完成时，可在可信测试网络运行 `npm run dev:next -- --hostname 0.0.0.0 --port 3000`。这个命令跳过项目的数据库初始化。客户端仍填写 Mac 的 IP。
3. 如果电脑能访问而手机超时，检查网络隔离、VPN、macOS 入站防火墙、是否连了访客 Wi-Fi。不要将开发端口转发到公网。异地开发使用受控的 HTTPS 测试环境。
4. HTTP 只用于隔离环境的虚拟数据。真机优先用受信任的 HTTPS 测试域名。按 [Apple 本地网络权限](https://developer.apple.com/documentation/bundleresources/information-property-list/nslocalnetworkusagedescription)、[ATS](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity) 和 [Android 网络安全配置](https://developer.android.com/privacy-and-security/security-config) 处理调试例外，发布包不放开全局明文流量。Android 声明 INTERNET 权限。
5. 普通邮箱联调不需要改数据库地址。涉及 Google、邮件重置及浏览器回调时，`APP_URL` 必须是浏览器可达、与提供商登记一致的站点根地址，不能带 `/api`。当前 localhost 回调无法直接在手机上回到 Mac。

**验证边界**　此次用同版本生产构建在 127.0.0.1:3000 临时运行，隔离 SQLite 库中两个独立 Cookie 会话实测通过注册、登录、跨端读写、作业去重和退出。测试后已停服。局域网 IP 是实测地址，尚未用物理手机验证可达性，当前开发库也未写入测试记录。端口 3218 是 Playwright 默认隔离环境，不能当共享开发站。

<a id="sync"></a>

## 2. 共用后端与数据互通

```text
网页 React ─────────┐
iOS / Android ──────┼── HTTPS /api ── Next.js 鉴权、校验、业务逻辑
家长授权只读页 ─────┘                    ├── 同环境 PostgreSQL / 私有文件
                                       └── 已配置的 AI、Google、通知服务
```

**建议技术方案**　新工程可用 React Native + TypeScript，先用开发构建验证原生 Cookie、流式响应和录音。已有 Swift/Kotlin 或 Flutter 团队也能按以下 HTTP 契约实现。不要把网页整体塞进 WebView。复用纯 TS 类型和计算规则前，检查依赖是否带有 Next.js、DOM、Node 或服务端密钥。若放在另一仓库，锁定接口基线并维护 JSON 契约测试。

| 数据 | 当前事实 | 手机处理 |
|---|---|---|
| 个人资料、学期、课程、作业、成绩册、日程、学习计划、笔记、私有资料、ESL、计时、毕业记录 | 账号级，主要通过 state 和集合 API | 登录后获取，写成功后按 ID 合并并重取受影响数据 |
| 成长档案、记忆卡、轮换课表、自建奖学金、家长授权状态 | 保存在 profile | 读同一份 profile。授权只走 family 接口 |
| GradePilot、课程 AI 知识树、考试、错题、复习 | 独立数据接口，state 不完整覆盖 | 单独加载。课程、账号切换时清掉前一个上下文 |
| 申请中心、阶段与截止日 | 账号级 applications | 共用清单版本，按第 2.2 节编辑 |
| 首页、导航、背景、Classroom 映射、学期与答题草稿 | 账号级 preferences | 按键更新，保留手机不使用的网页字段 |
| Classroom 授权、录音、临时结果 | 课堂连接在服务端加密存储 | 录音原件、未保存的 AI 输出及离线临时计时不自动上传 |

### 2.1 数据层实施顺序

1. 按环境创建一个 HTTP 客户端，统一 Cookie、超时、文件上传、错误翻译、请求取消和重试。基础地址已含 `/api`，拼接时去掉相对路径开头的斜杠，避免 URL 解析吞掉前缀。
2. 启动时先 `GET /me`，再 `GET /state`，401 回登录页，200 按 `profile.academicSetupPending` 决定是否展示学业设置。无网显示上次同步时间。切换账号或环境时取消旧请求并清空私有视图，迟到的响应不能写入新账号。
3. 写入成功后再显示“已同步”。重新进入前台、切换课程、下拉刷新时查询服务端。作业变化同时失效日历、成绩、首页与贡献缓存。现有接口是请求/响应模式，没有通用实时订阅。建议可见任务页每 30–60 秒刷新，后台暂停。
4. 普通 PATCH 只发改动字段。共享数组按第 2.2 节带版本写入。
5. 首版离线支持缓存只读课表、本人选择保留的卡片和未提交草稿。首次认证前不展示旧数据。敏感缓存加密并随退出清除。离线任务保存原始操作 ID、载荷和基线，恢复联网后先核对再补交。AI、导入、删除、授权操作不能静默重放。
6. 时间点传带时区偏移的 ISO 8601，推荐 UTC `Z`；纯日期用 `YYYY-MM-DD`，课表时间用 `HH:mm`。按 `profile.timezone` 显示，安省用户可选 `America/Toronto`。全天日程结束日期不包含当天，跨夏令时不能简单加 24 小时。

### 2.2 账号、申请与偏好 API

以下路径相对于 `API_BASE_URL`，已含的 `/api` 不要重复拼接。实现见 [路由](../src/app/api/%5B...path%5D/route.ts) 与 [同步校验](../src/server/mobile-sync.ts)。先登录，使用同一个 Cookie 容器。

**GET /me** 返回 `{userId,guest,locale,features:{mobileOAuth,deviceRegistration,sync,aiEnabled}}`。userId 为 UUID，开关是布尔值。aiEnabled 是个人偏好，服务是否可用取决于服务器配置。缓存键使用环境、userId 和资源 ID。之后每次访问工作区都带 `X-OSSD-Workspace: <userId>`。

**申请清单**使用全清单共用的版本。不同申请并发修改也会触发冲突。初始读为 `{"revision":0,"updatedAt":null,"value":[]}`。每次写入成功返回完整清单和递增版本，updatedAt 为 UTC 时间。最多 500 条，id 唯一。

| 请求 | 输入与输出 |
|---|---|
| GET /applications | 读取清单，value 是数组 |
| GET /applications/{id} | value 是单条记录，找不到返回 404 |
| POST /applications | 顶层带 revision 和各条目字段，可省略 id 由服务端生成。新增在最前 |
| PATCH /applications/{id} | 如 `{"revision":1,"stage":2,"notes":"已提交"}`，不修改 id |
| DELETE /applications/{id} | JSON 请求体如 `{"revision":2}` |
| PUT /applications | `{revision,value:[完整条目]}`，整体替换，用于导入或批量编辑。必须保留已有条目的 id |

首次新增示例。stage 从 0 到 5 依次为意向、准备中、已提交、已录取、已接受、已结束。deadline 为空或纯日期，url 为空或 HTTPS。include 表示先修课是否计入 Top 6。

```json
{"revision":0,"name":"Waterloo · Computer Engineering","required":"ENG4U MHF4U MCV4U SPH4U SCH4U","include":true,"url":"","stage":0,"deadline":"","notes":""}
```

**偏好**使用每个键独立的版本。`GET /preferences` 返回键到记录的映射。单项 `GET /preferences/{key}` 返回 `{revision,updatedAt,value}`，未设置为 0、null、null。`PUT /preferences/{key}` 传 `{"revision":0,"value":true}`（侧栏示例），`DELETE` 仅传 revision。删除后保留版本、value 为 null。单次申请或偏好请求体最多 6,000,000 字节，账号同步字段合计最多 12,000,000 字节、512 个键。

| key | value |
|---|---|
| sidebar-mini | 布尔值 |
| dashboard | 隐藏组件 ID 数组，空数组表示全部显示 |
| appearance-v2 | `{palette,background,paper,hidden,pins,dock}`。配色 iris / lake / rose / pine，背景 glow / grid / plain / photo。paper 为空串或 JPEG data URL，最多 5,200,000 字符。其余三项均为导航 ID 数组，见 [导航定义](../src/lib/navigation.ts)。手机使用纯色扁平组件，保留未编辑的网页字段 |
| classroom | `{auto:boolean,map:{"远端ID":"课程UUID"}}`，最多 20 项。授权凭证不会随偏好返回 |
| semester-draft | 四项 `[{target:"2",courses:[...]}]`，表示编辑中的规划。提交第 5.3 节的学期接口时附上 draftRevision，服务器在同一事务内清空对应临时草稿。勿与已提交的 profile.semesterDraft 混淆 |
| practice:{courseId} | courseId 为 UUID。传 `{quizId,responses:{"问题UUID":"答案"}}`，只在 quizId 匹配当前试卷时恢复。提交或放弃后 DELETE |

**并发编辑**　上述申请和偏好都能从 `state.profile.synced` 读取，申请键为 applications。直接 PATCH profile 不能写入 synced 或 revisions。修改 deck、portfolio、rotation（含 lessons）、awards 或 readNotifications 时，向 `PATCH /profile` 同时传每个改动字段的 `baseRevisions`。基线取编辑开始时的 `profile.revisions[key] ?? 0`。例如首次清空卡组用 `{"deck":[],"baseRevisions":{"deck":0}}`。

版本过期或缺少基线返回 **409**，响应为 `{error,latest}`。latest 为最新申请清单或偏好记录，未设置的偏好可能为 null。共享字段冲突时为 `{id,revision,value}`。保留本地草稿，比较基线、本地、远端，逐项确认后再提交。不要只替换版本号重试。其他通用集合沿用第 5 节语义。

### 2.3 分页和增量同步

1. 首次调用 `GET /sync?limit=100`，在空的临时缓存重建。之后用 `GET /sync?cursor=<UUID>&limit=100`。limit 范围 1–200。返回 `{changes,cursor,hasMore}`。每页变更与游标一起落盘，hasMore 为 true 时继续，最后一页可能为空。完整重建成功后替换之前的缓存。
2. 单项为 `{collection,id,deleted,value}`。profile/self 代表去掉 synced 的个人资料，synced/{key} 单独覆盖对应记录，其他集合按 id 更新。课程等记录删除时 deleted 为 true 且不带 value。偏好删除保留 value 内的版本号，实际偏好值为 null。申请按整份清单替换，消失的 id 即已删除。
3. 服务端比较上次游标的内容摘要，返回最终状态差异。翻页时有并发写入也可能再次返回同一项，按 id 覆盖。游标从创建起有效 7 天，跨账号或过期返回 **410**，丢弃游标后重新分页。也可直接 `GET /state` 获取快照，但它不签发游标。
4. 范围与 state 一致。文件只同步元数据，下载用 uploads。GradePilot、课程 AI 练习历史和授权状态仍用各自接口，在进入相关页面或回到前台时刷新。网页工作区重新聚焦及可见时每 60 秒重新读取 state。没有 WebSocket 实时广播。

### 2.4 手机 Google 登录与设备注册

**系统浏览器回跳**　沿用项目的本地账号模式（SQLite 或本地 PostgreSQL）Google 登录。服务端设置 APP_URL、GOOGLE_CALENDAR_CLIENT_ID、GOOGLE_CALENDAR_CLIENT_SECRET 和 MOBILE_REDIRECT_URI。Google 控制台登记 `<APP_URL>/api/auth/google-callback`。MOBILE_REDIRECT_URI 要使用 App 已关联的固定 HTTPS Universal Link / Android App Link，不带查询或片段。托管 Supabase 模式和未配置环境使用邮箱登录。Google 登录与日历可使用任意 Google 账号，包括 Google Workspace 账号（不拒绝 `hd`）。Google Classroom 另走独立 OAuth，可使用任意 Google 账号，包括与该个人账号相同的账号（相同 `sub` 也允许），不要求 Workspace 域名。

1. App 生成随机 verifier（43–128 个 RFC 7636 非保留字符），challenge 为 SHA-256 后的无填充 base64url。另生成 22–128 字符随机 base64url state，暂存这两项。
2. 用系统浏览器打开 `GET /auth/mobile?redirect_uri=<编码后的精确地址>&challenge=<challenge>&state=<state>&lang=zh`。新用户先在网页补资料。成功回到固定地址，查询参数含 userId、code、state。核对地址与 state，不记录完整回跳 URL。
3. 在 App 网络容器 **POST /auth/mobile-exchange**，传 `{userId,code,verifier}`。兑换码 90 秒内一次有效。成功返回 `{userId}` 并签发独立 HttpOnly 会话 Cookie。失败重开流程。再读 me 和 state 判断是否进入学业设置。

**原生设备**　每次安装生成稳定 deviceId（UUID）。通知许可通过后 `PUT /devices/{deviceId}`，传 `{"platform":"fcm","token":"实际令牌"}` 或 apns。FCM 长度 16–4096，APNs 为 64–512 个十六进制字符。返回 `{deviceId,registered:true}`，密文保存 30 天，轮换时和到期前重新注册。关闭通知时 `DELETE /devices/{deviceId}`。退出前 `POST /auth/logout` 带 `{deviceId}`，省略时用当前安装 Cookie。切换账号先解绑。接口负责注册与解绑，网页 Web Push 定时任务只发送浏览器通知。原生投递还需要 APNs / FCM 服务凭据与发送任务，不能用注册成功判断送达。

### 2.5 上线与旧数据迁移

- 先备份数据库并保留原加密密钥。PostgreSQL 按序应用至 [0011_dual_google_accounts.sql](../drizzle/0011_dual_google_accounts.sql)（另含 0010_assessment_sources），本地环境用 `npm run dev` 自动执行迁移和授权。SQLite 首次启动自动建表。应用和偏好在原账号 profile 的 JSON 中，mobile_private 存放加密凭证、一次性登录记录和游标摘要。服务端需要有该表权限，不能把权限授予客户端。
- 升级后在**原站点、原浏览器、原账号**打开网页。localhost、127.0.0.1、局域网 IP 和不同端口的浏览器存储互相独立。旧学期与答题草稿需要在仍保有 sessionStorage 的原标签页刷新。已清除或已随关闭标签页丢失的内容无法从数据库恢复。
- 网页按账号查找旧键，预览并确认，申请按 UUID 去重，写入后回读一致才删除原件。不同值冲突、验证失败或取消都会保留原件。多个浏览器请分别导入。旧 Classroom Cookie 在同账号校验通过后自动迁入服务端，已有连接或主动断开记录优先。连接后所有设备共用，断开也对整个账号生效。
- 新操作直接写 API。刷新中断时，尚未确认的写入可临时留在当前标签页的 sessionStorage，恢复时校验远端版本，确认后清理。登录信号、语言 Cookie、同步节流时间和系统权限属于设备运行状态。不要在导入确认前清理浏览器数据。
- 验收用 [双客户端测试](../tests/e2e/mobile-sync.spec.ts) 和 [登录兑换测试](../tests/mobile-sync.test.ts)。真机另测关联链接、前后台切换、退出解绑和第二账号隔离。

<a id="screens"></a>

## 3. 页面、功能与交互

**建议底栏为「今天 / 课程 / 日历 / 学习 / 我的」**。只在一级页面显示，保留各标签滚动位置。右上角放全局搜索。新增入口随页面变化，避免悬浮按钮挡住内容。以下为目标功能清单，按批次交付。

| 入口 | 页面和关键操作 | 数据与异常状态 |
|---|---|---|
| 登录与首次设置 | 邮箱登录、注册、找回密码、资料、学校、时区、四学期选课、草稿 | 支持已登录、待验证、未完成设置、过期四种状态。访客只用于体验 |
| 今天 | 下一节课、紧急作业、今日复习、目标分差、学习时长与贡献图。点任务直达详情 | 无课先引导选课。分数未知显示“暂无成绩”。学习管家先预览，确认后写日历 |
| 课程 | 课程列表 → 课程详情 → 作业、成绩、资料、笔记、AI 学习 | 课程代码和颜色用于识别。删除课程前明确列出将删除的作业与成绩 |
| 作业助手 | 选已有作业或上传要求与 Rubric，补充草稿 → 查看评分标准、步骤与反馈 → 保存笔记 | 提交前显示发送内容。AI 输出可编辑，不能自动提交给教师 |
| 成绩单 | 拍照或选 PDF → 裁剪遮盖个人信息 → 识别 → 逐行修改 → 确认导入 | 标出缺学分、非最终成绩、重复课程与错误行。识别结果不得直接写库 |
| 成绩册与 GradePilot | 加权成绩、未评分项、目标计算、趋势、大学目标、历史报告 | 两套记录分开展示，显式预览同步。未评分不能按零分计算 |
| 日历与学校课表 | 日、周、月视图，Day 1/2、教室、教师、假期、上下课、考试、智能排程 | 工作日轮换，跳过周末及指定假日。轮换表和日历事件是两套数据，展示时合并，避免重复提醒 |
| 学习与专注 | 开始、暂停、恢复、结束、手动补录、历史、沉浸计时 | 服务端 session 为准。锁屏后按 resumedAt 重算，不能每秒向服务器写入 |
| AI 导师与考试 | 资料上传、知识树、原文引用、双语初学者模式、模拟题、错题和间隔复习 | 按课程隔离。支持停止生成、无授权、模型不可用、失败重试。保留测验草稿 |
| 记忆卡片 | 从材料生成 → 预览入库 → 点击翻面 → 再学或记住 | 今日到期优先，答对间隔 1、3、9 天，最长 120 天。与 ESL 单词、AI 概念复习分开 |
| 课堂录音 | 先征得在场人员同意 → 麦克风授权 → 录音、暂停、停止 → 校对转写 → 双语字幕、总结、重点 → 保存 | 建议使用原生语音识别，支持手工粘贴。录音中持续显示状态，来电中断保留片段。后端只接收文字生成双语结果，未提供音频转写或实时翻译接口 |
| 笔记、资料和 ESL | Markdown、父子笔记、收藏、标签、插图、双链、单词复习、写作反馈 | 保留原始 Markdown、内部引用和文件权限。端上不支持的块不得在保存时丢失 |
| 申请与毕业 | 学分进度、毕业缺口、专业先修课、Top 6、历史分段、申请进度 | 采用 [现有算法](../src/lib/admissions.ts)。目前仅部分滑铁卢工程项目有 [2022 安省分组数据](https://uwaterloo.ca/engineering/sites/default/files/uploads/documents/2023_uwaterloo_engineering_admissions_brochure.pdf#page=33)。显示来源与年份，不换算个人录取概率 |
| 奖学金 | 成绩范围匹配、申请条件、加元金额、截止日、自建奖项 | 内置 [Waterloo 入学奖学金](https://uwaterloo.ca/future-students/financing/scholarships)，非完整加拿大目录。匹配仅为成绩初筛 |
| 成长与成就 | 志愿时数、社团、竞赛、获奖、简历预览与 PDF 分享，XP、等级、连续学习、徽章 | 复用 [student.ts](../src/lib/student.ts) 的统计规则。志愿经历不自动认定为校方认可学时 |
| 家长 | 学生勾选成绩、作业、学习进度，生成或撤销链接。接收方只读，支持过期页 | 持链接者均可读取授权类别，不是实名家长账号。无编辑、无笔记或对话访问 |
| 我的与搜索 | 中英文、深浅色、通知、AI 授权、账户、Google 集成、退出、删除账号。搜索课程、作业、文件、笔记和知识点 | 搜索框支持外接键盘 ⌘K / Ctrl+K。结果按类型分组并标课程，点知识点打开对应课程。手机安装走原生分发，现有 PWA 可作网页备用入口 |

<a id="ui"></a>

## 4. UI 设计规范

**全扁平化，禁止 Liquid Glass／液态玻璃、磨砂模糊、半透明导航、渐变、光晕、浮雕、厚阴影和悬浮胶囊底栏。** 手机沿用 ScholarOS 的花瓣标识、语义色和信息结构。网页现有渐变、壁纸、悬浮球与卡片装饰不带入手机。系统授权弹窗遵循系统样式。

| 设计变量 | 浅色 | 深色 | 用法 |
|---|---|---|---|
| canvas | `#F6F7F9` | `#15161A` | 页面底色 |
| surface | `#FFFFFF` | `#202127` | 导航、列表、表单、弹窗，全部不透明 |
| text / secondary | `#181B24` / `#555E70` | `#F4F5F7` / `#B8BECA` | 正文、时间与辅助说明 |
| line | `#DFE3EA` | `#373A43` | 1 单位分隔线，不靠阴影分层 |
| primary / onPrimary | `#5940B5` / `#FFFFFF` | `#C5B5FF` / `#201737` | 主按钮、选中态、当前日期 |
| success / danger | `#12684D` / `#AF2638` | `#83E5C2` / `#FF9BA7` | 同时显示文字和图标，颜色不单独传意 |

- 用逻辑单位布局，间距取 4、8、12、16、24、32。左右 16，区块间 24，列表行至少 56，操作热区至少 48×48。卡片圆角 12，按钮和输入框 8。底栏贴边，内容避开安全区和键盘。
- 系统无衬线字体，标题 26/32 半粗，分组 18/26，正文 16/24，说明 13/20。数字使用等宽数字。适配动态字号、读屏、英文长词和中文换行。业务状态枚举固定英文，渲染时翻译。
- 统一 22–24 的线性图标。每屏一个主操作，删除放在更多菜单。图表用纯色折线、柱形和文本摘要，点按显示精确值。分数变化同时展示方向和数值。
- 小选择用实色底部面板，长表单和 AI 会话用全屏页面。切换、翻卡用 120–180 ms 位移或淡入，开启减少动态效果时关闭。加载、空态、错误、无权限、离线、待同步必须有独立文案和下一步。
- 日期和时段的触摸目标不要挤在月历格里，点日期后在下方展示任务。AI 入口放在学习页与相关详情页。专注模式隐藏底栏和无关通知，始终保留退出按钮。

### 重点页面线框

```text
今天                          课程详情                     成绩单核对
12月24日 周四        搜索      ‹ ENG4U              更多    ‹ 核对课程           2/3
──────────────────────        ───────────────────────      ───────────────────────
下一节 · Day 2                英语 12                     ENG4U       已匹配
09:00  ENG4U  203             当前 86%   目标 90%          总评 [ 86 ]   学分 [ 1 ]
──────────────────────        作业  成绩  资料  笔记        ───────────────────────
今天要交              2       待完成                 2     MHF4U       缺少学分
○ Essay        17:00          ○ Essay        今天 17:00    总评 [ 91 ]   学分 [   ]
○ Lab          20:00          ○ Reading      明天 09:00    请照原件填写，或取消此行
──────────────────────        ───────────────────────      ───────────────────────
复习 6 张卡    [开始]         [ 新增作业 ]                 [ 确认导入 2 门 ]
今天 课程 日历 学习 我的       详情页保留返回               未解决错误时禁用确认
```

<a id="api"></a>

## 5. 现有手机业务 API 手册

以下路径均相对于 `API_BASE_URL`。例如 `GET /state` 实际请求 `http://192.168.1.189:3000/api/state`。表格中的 `:id` 表示替换为实际值，`?` 在字段名后表示选填。本文覆盖学生、家庭与集成业务，不包括管理员面板及服务端定时任务。涉及嵌套字段时以本仓库对应版本的 schema 为准。

### 5.1 请求约定

| 项目 | 现有行为与客户端要求 |
|---|---|
| 会话 | 登录成功由服务端设置 Cookie。本地模式使用 HttpOnly 的 `ossd-session`，托管模式还可能有多条 Supabase Cookie。使用系统或原生网络库的持久 Cookie 容器，接收全部 Set-Cookie，包括刷新和重定向响应。不要从 JSON 找 accessToken |
| 请求头 | 普通写请求使用 `Content-Type: application/json`。无参数 POST 发 `{}`。文件、原始二进制、NDJSON 另见下文。GET 不带 body |
| 工作区 | `X-OSSD-Workspace` 是可选的用户 ID 一致性检查，不能代替 Cookie。不匹配返回 401。登录后调用 GET /me 取得 userId |
| 来源 | 写请求检查 Origin 和 Sec-Fetch-Site。原生 HTTP 客户端正常发送请求，不伪造来源。网页与 WebView 跨域请求可能返回 403，不要开放任意来源携带凭证 |
| 幂等 | 通用集合新增、文件上传、计时开始与补录、学期内创建课程使用 `Idempotency-Key`。每次**逻辑新增**生成 UUID，同一载荷超时重试沿用该值。相同键可能直接返回旧记录，不能用于更新。AI、授权、同步、导入等没有统一去重保证 |
| 响应 | 普通成功直接返回对象或数组，无统一 data 包裹。新增集合记录和上传一般为 201，其余多为 200。实体通常包含 id、createdAt、updatedAt。普通 JSON 请求上限 2,000,000 字节，具体字段还会单独校验 |
| 错误 | JSON 常见形态为 `{"error":"说明文字"}`。400 参数或流程错误，401 重新验证登录态，403 检查授权或来源，404 资源已移除，405 操作不支持，409 保留草稿并合并，410 游标失效需重建，413 文件过大，415 格式错误，422 字段无效，429 限流，502/503 外部服务或配置不可用 |

建议普通请求超时 20 秒，长耗时 AI 任务按路由设置 120–300 秒并提供取消。网络失败与服务端明确拒绝分开处理。日志只记录路径模板、状态码、耗时和匿名请求 ID，不记录 Cookie、分享链接、成绩单、原始语音、提示词和作业正文。

### 5.2 登录与账户

| 方法和路径 | 请求 | 返回及处理 |
|---|---|---|
| POST /auth/login | `{email,password,locale?}` | `{"redirect":"/dashboard"}` 或 `/academic-setup`，保存 Cookie 后读 state |
| POST /auth/register | email、password、firstName、lastName、birthDate、age、enrollmentDate、locale? | 返回 redirect 或 `{message}` 要求验证邮箱。密码至少 8 字符，年龄为与生日相符的整数 |
| POST /auth/guest | `{"locale":"zh"}` | 本地模式体验账号，两个设备分别创建访客不会互通 |
| POST /auth/reset | `{email}` | `{message}`，本地邮件在开发机的 .cache/ossd/mailbox |
| GET /auth/callback | 使用邮件中完整链接 | 浏览器处理验证或恢复会话 |
| POST /auth/password | `{password}` | 依赖有效恢复会话，成功返回 redirect |
| POST /auth/logout | `{}` | `{"redirect":"/login"}`，清本设备用户缓存与通知 |
| POST /auth/delete | `{}` | 删除当前账号。界面必须二次确认，不做自动重试 |
| GET /auth/google?lang=zh | 系统浏览器启动 | GET /auth/google-callback 处理重定向，首次注册可能进 /register?google=1，再由网页 POST /auth/google-register 补资料 |

**移动端注意**　邮箱登录的相对路径映射为本地路由。Google 使用第 2.4 节的一次性回跳流程。系统浏览器与 App 的 Cookie 容器独立。

### 5.3 工作区、个人资料与学期

- `GET /state` 返回当前账号全量工作区。以下为结构示意，profile 仅列部分字段，不能把示例覆盖写回。

```json
{
  "profile": {"name":"Demo Student","locale":"zh","theme":"light","timezone":"America/Toronto","academicSetupPending":false},
  "courseTemplates":[], "courses":[], "assignments":[], "grades":[],
  "calendar":[], "plans":[], "sessions":[], "resources":[], "notes":[],
  "words":[], "reviews":[], "writing":[], "conversations":[], "messages":[], "graduation":[]
}
```

- `GET /profile` 返回 Profile。 `PATCH /profile` 只提交修改字段，返回最新 Profile。例如 `{"locale":"zh","theme":"light","dailyGoal":90,"timezone":"America/Toronto"}`。locale 为 zh 或 en，theme 为 light 或 dark，dailyGoal 单位为分钟。不要把全量 profile 当 PATCH 载荷。
- AI 权限分别为 `aiEnabled`、`aiDocuments`、`aiGrades`、`aiGraduation`。必须由用户主动选择。通知字段为 `reminders`、`emailReminders`、`emailReminderMinutes`（15、60 或 1440）、`readNotifications`。浏览器推送订阅另行处理。
- `POST /semester-plan/draft` 发送 `{semesters:[{target:"2",courses:[...]}]}`，草稿 target 是字符串。 `POST /semester-plan` 发送 `{semesters:[{targetCredits:2,courses:[...]}]}`。两者都要 **4 项**，示例仅展示单项。课程可为 `{kind:"existing",courseId}`、`{kind:"template",templateId}` 或 `{kind:"new",code,name,credits}`。成功返回 Profile。正式保存时正学分学期需选择课程，零学分学期只允许非学分课程。不要用 profile PATCH 跳过引导。
- `POST /courses/import` 接收 `{"text":"ENG4U,92,1,English\nMHF4U,88,1,Advanced Functions"}`，返回 `{"imported":2,"skipped":0}`。每行依次为代码、总评、学分、可选名称。已有代码跳过。先用 [导入规则](../src/lib/completed-courses.ts) 预览，最多 100 行、24,000 字符。

### 5.4 通用集合与字段

默认使用 `GET /:collection` 取数组、`GET /:collection/:id` 取详情、`POST /:collection` 新增、`PATCH /:collection/:id` 局部修改、`DELETE /:collection/:id` 删除。删除通常返回被删除记录。以下行如有特殊规则优先遵循。标题字段 title 通常为 1–180 字符，引用 ID 为 UUID，部分可选关联使用空字符串。金额、成绩、权重、学分传 JSON 数字。

| collection | 常用字段与特殊规则 |
|---|---|
| courses | code、name 必填。credits、teacher、school、subject、gradeLevel、startDate、endDate、targetGrade、color、status。状态为 Not Started / In Progress / Completed / Dropped |
| courseTemplates | code、name、school 必填，支持 credits、gradingRules、semesterSchedule、description、schoolWebsite |
| assignments | title、courseId、dueDate 必填。description、type、priority、difficulty、studyMinutes、status、attachmentId、feedback、score、maxScore、weight。状态为 Not Started / In Progress / Submitted / Graded |
| grades | title、courseId、category、score、maxScore、weight、gradedAt、status。默认 Graded 需有分数，无分数用 Ungraded。weight 用 20 表示 20%，同课成绩和作业权重总和不能超过 100 |
| calendar | title、startAt、endAt、type、courseId、description、allDay。全天用 `{"start":"2027-04-08","end":"2027-04-09"}`，仍传起止时间。type 可为 Personal Event、Study Session、Exam、Quiz、Assignment Deadline、University Application Deadline |
| plans | title、startAt、endAt、courseId、description。type 为 Study / Review / Weekly Goal，status 为 Not Started / Completed。自动排程的 sourceKey 保留 |
| sessions | 读取、删除走集合，新增和状态修改走 /study。不能直接 POST /sessions 或 PATCH /sessions/:id |
| resources | 文件元数据。上传走 /uploads，允许 PATCH 元数据，文件内容走授权下载 |
| notes | title、content（Markdown，最多 250,000 字符）、chapter、tags 数组、favorite、parentId、courseId。删除上级笔记会解除下级关联 |
| words / reviews | words 用 word、definition、example、courseId。新增复习用 `POST /reviews` 传 title、wordId、success。服务端更新单词复习级别和日期。reviews 不支持 PATCH |
| writing | title、original、revision、mode、courseId |
| conversations / messages | 按 conversationId 组织消息。messages 由 AI 服务写入，禁止直接新增或 PATCH。删除会话会清其消息 |
| graduation | ruleId、requirementKey、status、verified、courseIds、communityHours、literacyMethod、onlineCredits、onlineOptOut、notes。先取规则再填，不写死毕业政策 |

**例：新建作业**　先从课程列表拿到真实 UUID。请求 `POST /assignments`，附上 Idempotency-Key。以下日期只作示例。

```json
{
  "courseId":"76d08bab-5b8a-42e6-9dfe-40226cfd98ed",
  "title":"Essay outline",
  "type":"Essay",
  "dueDate":"2027-04-08T21:00:00.000Z",
  "priority":"High",
  "difficulty":"Medium",
  "studyMinutes":60,
  "status":"Not Started"
}
```

201 返回实体，保存响应里的 id。开始时 `PATCH /assignments/:id` 发 `{"status":"In Progress"}`。已评分时发 `{"status":"Graded","score":18,"maxScore":20,"weight":10}`。未评分不能按 0 分入均分。删除课程会移除对应作业与成绩，并影响学期及其他关联，必须展示影响范围。

### 5.5 学习、日历、贡献和毕业

| 方法和路径 | 请求与返回 |
|---|---|
| POST /study/start | `{courseId?,notes?}` → Session。只允许一个未结束会话 |
| POST /study/pause、/study/resume、/study/finish | `{id,notes?,confirmed?}` → Session。超过 8 小时收到确认提示后，由用户决定是否带 confirmed:true 重试 |
| POST /study/manual | `{courseId?,startedAt,endedAt,notes?,confirmed?}` → Session。结束时间不能在未来 |
| GET /contributions、/contributions?year=2027 | `[{date,count,level,seconds}]` |
| GET /contributions/stats、/contributions/2027-04-08 | 分别返回统计与指定日活动列表 |
| GET /graduation/rules、/graduation/check | 分别返回规则和 `{needsAttention}`。check 是近期提醒，不是完整毕业判定 |
| POST /graduation/advice | `{}` → 带 generatedAt 的建议。需相应 AI 授权 |
| GET /calendar-tools/preview、/calendar-tools/settings | 分别返回 `{aiAvailable}` 和 `{google,emailAvailable}` |
| POST /calendar-tools/preview | 下方请求 → `{availability,from,estimates,fingerprint,blocks,remaining}`，remaining 为尚未排入的时长 |
| POST /calendar-tools/apply | 回传原预览的 availability、from、estimates、fingerprint，另设 count 为 blocks.length → `{count}`。零时段不可提交，409 时重新预览 |

```json
{"availability":{"start":"16:00","end":"22:00","minutes":[90,90,90,90,60,120,120],"days":14},"ai":false}
```

minutes 从周一到周日，days 只支持 7、14、30。已有计划与忙碌时段由服务端处理。计时会话的状态为 Running、Paused、Completed。运行中用 durationSeconds 加上从 resumedAt 到当前时间的秒数，恢复前台应重新拉取会话。

### 5.6 文件、AI 导师和课程学习

- `POST /uploads` 使用 multipart/form-data，file 为文件，title、courseId、category、tags 可选，tags 为逗号分隔字符串。让网络库生成 boundary。返回 201 和 Resource。支持 PDF、DOCX、PPTX、TXT、Markdown、PNG、JPEG、GIF、WebP，普通上传限 20 MiB，Vercel 限 4 MiB。
- `GET /uploads/:id` 读取文件，加 `?download=1` 下载。 `DELETE /uploads/:id` 删除。用同一会话下载到受保护的临时文件，不把 filePath 当公开 URL。
- `POST /ai/chat`、`/ai/summarize`、`/ai/quiz` 接受 `{prompt,mode?,courseId?,conversationId?,resourceId?,noteId?,language?,persist?}`。prompt 最多 16,000 字符。资料与笔记二选一。language 取 Standard English / Beginner English / Chinese Explanation，persist 默认 true。
- 这三个 AI 接口成功响应为 **application/x-ndjson**。按 UTF-8 增量解码，保留未完成行，按换行拆 JSON。不要假设一个网络分块就是一个对象。可能只有 result 而没有 delta。用 result.content 替换临时文本，收到 error 或无结果断流提示失败。以下只展示部分字段。

```jsonl
{"delta":"Velocity"}
{"result":{"content":"Velocity has direction.","conversationId":"76d08bab-5b8a-42e6-9dfe-40226cfd98ed","citations":[]}}
```

以下均为 **POST /assistant/动作名**，使用普通 JSON。除 overview 外每个请求都要带 courseId。

| 动作 | 额外请求字段 | 返回或下一步 |
|---|---|---|
| overview | 无 | totals、due、weak、recent、lastQuiz |
| load | 无 | materials、concepts、turns、practice |
| process / preview | resourceId | process 返回 ok 后重新 load，preview 返回原文段落 |
| status | conceptId、status | Not Started / Learning / Mastered，更新后重新 load |
| ask | question、language 为 zh 或 en，选传 conceptId 或 source，不能同时传 | 课程问答 Turn，含引用。source 为 `{resourceId,index,text}` |
| beginner | resourceId、index、text、language | 双语讲解，所选原文最多 1200 字符 |
| clear | conceptId 可选 | 清除对应会话，不能无提示执行 |
| practice | input 见下文 | 成功返回 ok 后重新 load，读取 practice.active、history 和 reviews |

```json
{"courseId":"76d08bab-5b8a-42e6-9dfe-40226cfd98ed","input":{"action":"generate","count":5,"difficulty":"medium","kinds":["choice","short"],"exam":true}}
```

题数 1–10，难度 easy / medium / hard，题型 choice / boolean / blank / short。input 还支持 `{"action":"review"}`、`{"action":"discard","quizId":"…"}`、`{"action":"submit","quizId":"…","answers":[{"id":"题目 UUID","answer":"回答"}]}`。未交卷时服务端不返回答案。课程测验和通用导师的 /ai/quiz 是独立流程。

### 5.7 学生工具箱与搜索

接口为 **POST /student?action=动作名**，action 放查询串。除 topics 外需开启 AI 与资料共享。上传前提示遮盖姓名、学号等身份信息。AI 操作返回结果后由人确认，再单独保存。

| 动作 | 请求 | 响应与持久化 |
|---|---|---|
| topics | `{}` | `[{course,id,title,detail}]`，course 是课程 ID。按 title、detail 搜索，点结果以课程和概念 ID 打开知识树 |
| extract | 路径再加 `&name=file.pdf`，请求体为文件原始字节，非 multipart，限 4,000,000 字节，扩展名与内容要匹配 | `{text,warnings}`。提取不等于保存资料，图片和扫描页可能调用视觉模型 |
| homework | `{text,draft?}` | `{rubric,steps,feedback}`，转成 Markdown 后 POST /notes |
| report | `{text}` | `{courses:[{code,grade,credits,name}]}`，grade、credits 可能为 null。缺失值不能推断成 0，确认后走 courses/import |
| cards | `{text}` | `{cards:[{front,back}]}`，去重、添加 id、due 和 interval 后 PATCH /profile |
| lecture | `{text}` | `{summary,points,subtitles:[{en,zh}]}`，按顺序展示，无音频时间码。可保存到 notes |

分析输入 text 上限 60,000 字符，draft 上限 30,000 字符。全局搜索在 state 中查课程名与代码、作业、笔记正文与标签、文件名与标签、计划和日程，合并 topics。现有搜索不覆盖所有文件的未提取原文。

| PATCH /profile 字段 | 保存格式 |
|---|---|
| deck | 最多 500 项 `{id,front,back,due,interval}`，due 为日期，interval 为 0–120 天 |
| portfolio | 最多 300 项 `{id,kind,title,day,hours,detail}`，kind 为 service / club / award / competition |
| awards | 最多 100 项 `{id,title,amount,minimum,criteria,deadline}`，minimum 为 0–100 |
| rotation | `{anchor,skip,lessons}`，anchor 为 Day 1 日期，skip 为假期日期数组。每节课 `{id,day,course,teacher,room,start,end}`，day 是字符串 "1" 或 "2"，course 是显示文本。最多 50 节，保存前校验同日冲突 |

以上内嵌条目的 id 由客户端生成 UUID。成就由活动派生，每条贡献 10 XP，已完成学习累计每整分钟 1 XP，每 250 XP 升一级。没有可写的成就接口。

### 5.8 GradePilot

全部使用 **POST /gradepilot/动作名**，点号是路径原文。它有自己的状态和同步规则。

| 动作 | 请求与结果 |
|---|---|
| load | `{}` → assessments、goals、history、reports |
| assessment.save | `{id?,courseId,name,type,status,score?,maxScore,weight,assessmentDate?,notes?}` → 保存记录。type 为 assignment / quiz / test / midterm / final / project / presentation / other，status 为 graded / pending / upcoming |
| goal.save | `{id?,universityName,program,targetAverage,targetCourseIds?,applicationYear?,notes?}` → 保存目标 |
| assessment.delete / goal.delete | `{id}` → `{ok:true}` |
| sync.preview | `{}` → `{candidates,counts}`，由用户确认候选项，防止成绩重复统计 |
| sync.apply | `{createKeys,updateKeys}` 两个字符串数组 → `{created,updated}` |
| analysis.generate / analysis.report | 分别传 `{}` 生成报告或 `{id}` 打开已存报告。AI 成绩分析需要 aiGrades |

### 5.9 家长、Google 和推送

| 方法和路径 | 请求与行为 |
|---|---|
| POST /family | `{"action":"create","grades":true,"work":false,"study":true}`，三个布尔值均传，至少选一个 → `{token}`。生成 `<网站根地址>/family#<token>`，不要拼到 /api 后 |
| POST /family | `{"action":"read","token":"…"}`，无需学生 Cookie，只返回获授权的 grades、work、study。无效、过期或已撤销返回 404。前台每分钟刷新，失败时隐藏旧数据 |
| POST /family | `{"action":"revoke"}` → `{}`。需要学生会话。重发链接也会撤销上一条。不要将 token 放入 URL 查询参数、埋点或日志 |
| POST /calendar-tools/google-start | `{}` → `{url}`，浏览器经 GET /calendar-tools/google-callback 完成。连接后 google-sync、google-refresh、google-disconnect 都是同前缀 POST |
| POST /classroom | body.action 为 status、start、courses、sync、disconnect 或 migrate（旧网页 Cookie 迁移）。status 返回 configured、connected、account{email,hostedDomain}、lastSyncedAt、syncError。start 返回 url，使用系统账号选择器连接任意 Google 课堂账号（可以是同一 Google 账号，也无需 Workspace）；GET /classroom 完成回调。courses 返回 connected、account 及课程列表（含 courseState、section、room 等只读信息）。sync 另传 `{"map":{"Google课程ID":"本地课程UUID"}}`，最多 20 门，返回 connected 及 assignments、notes 变更数；绑定的课程状态按 Classroom courseState 同步（ACTIVE→In Progress、ARCHIVED→Completed、PROVISIONED→Not Started），作业标题/截止时间/类型按 Classroom 同步，同时读取学生本人提交状态、迟交标记和教师给分。connected:false 或 reconnectRequired:true 需重新授权。`status` 的 syncError 可为 admin-restricted、access-denied、reauth 或 failed |
| POST /push | 仅现有网页 Web Push。body.action 为 key → publicKey、subscribe 另传 sub、off 关闭。目前每账号一个浏览器订阅。原生 APNs / FCM token 使用第 2.4 节的 PUT /devices/{deviceId} |

Google 回调依赖同一浏览器的状态 Cookie。Classroom 使用独立的 Google 授权，任意 Google 账号均可连接，`sub` 可与个人登录账号相同，也不要求 Workspace 账号；管理员限制 OAuth 或 Classroom API 时，回调状态会返回 admin-restricted 或 access-denied，status 的 syncError 也会保留该原因。Classroom 的自动同步目前仅在网页首页可见并启用时按 15 分钟间隔检查。手机先读服务端已同步的记录。网页推送的 job、日历后台任务、管理员接口及密钥均不能放进 App。

<a id="smoke"></a>

## 6. 可复制的双端联调脚本

在已经启动的网站旁另开终端。用**专用测试账号**在网页创建一门课程并保持登录，再运行下面脚本。只使用 Python 3 标准库，密码不会出现在命令历史中。脚本会创建一条真实测试作业，结束后保留它便于核对。要换环境可先设置 `SCHOLAR_API`，不要用真实学生账号在 HTTP 上测试。

```bash
python3 - <<'PY'
import datetime, getpass, http.cookiejar, json, os, urllib.error, urllib.request, uuid

base = os.environ.get("SCHOLAR_API", "http://127.0.0.1:3000/api").rstrip("/")
client = urllib.request.build_opener(
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
)

workspace = None

def call(path, body=None, key=None):
    headers = {"Accept": "application/json"}
    if workspace:
        headers["X-OSSD-Workspace"] = workspace
    if key:
        headers["Idempotency-Key"] = key
    payload = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        payload = json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=payload, headers=headers)
    try:
        with client.open(req, timeout=20) as res:
            return json.load(res)
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"{path} HTTP {exc.code} {exc.read(300).decode(errors='replace')}")

email = input("测试邮箱: ") if os.isatty(0) else None
if not email:
    with open("/dev/tty") as tty:
        print("测试邮箱: ", end="", flush=True)
        email = tty.readline().strip()
call("/auth/login", {"email": email, "password": getpass.getpass("密码: ")})
try:
    workspace = call("/me")["userId"]
    applications = call("/applications")
    preferences = call("/preferences")
    print("申请数量", len(applications["value"]), "清单版本", applications["revision"], "偏好键数", len(preferences))
    cursor = None
    while True:
        result = call("/sync?limit=100" + ("&cursor=" + cursor if cursor else ""))
        cursor = result["cursor"]
        if not result["hasMore"]:
            break
    courses = call("/courses")
    if not courses:
        raise SystemExit("请先在网站创建一门测试课程")
    course = courses[0]
    key = str(uuid.uuid4())
    due = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=2)
    body = {"courseId": course["id"], "title": "Mobile test " + key[:8],
            "dueDate": due.isoformat(timespec="seconds"), "priority": "Medium"}
    task = call("/assignments", body, key)
    retry = call("/assignments", body, key)
    assert task["id"] == retry["id"], "重复请求没有返回同一条作业"
    print("课程", course["code"], "作业", task["title"], "已验证同键去重")
    print("在网站刷新，将该作业改为进行中，然后按回车", flush=True)
    with open("/dev/tty") as tty:
        tty.readline()
    current = call("/assignments/" + task["id"])
    while True:
        result = call("/sync?cursor=" + cursor)
        if any(item["collection"] == "assignments" and item["id"] == task["id"]
               and not item["deleted"] and item["value"]["status"] == current["status"]
               for item in result["changes"]):
            break
        assert result["hasMore"], "增量结果未包含最新作业"
        cursor = result["cursor"]
    print("读取到的状态", current["status"], "已核对增量同步")
    assert current["status"] == "In Progress", "请确认登录的是同一账号且网站已保存"
finally:
    call("/auth/logout", {})
PY
```

脚本适用于 macOS / Linux 交互终端（使用 /dev/tty）。先在电脑跑通，再将同一测试账号用于手机。手机端复测时还应测试由网页新增、手机改状态，以及一端退出后另一端是否仍按各自会话工作。

### 常见问题定位

| 现象 | 先检查 |
|---|---|
| 连接被拒绝 | 服务是否启动、实际端口、监听地址、手机是否误用了 localhost |
| 登录成功后 state 仍 401 | Cookie 是否被网络库接收、保存并随下一次请求发送。检查域名是否混用、Secure 与 HTTP 是否冲突、是否带了错误工作区头 |
| 网页有数据，手机为空 | 是否同一部署、同一邮箱、同一数据库。是否一边用了访客。申请清单和界面偏好请先看第 2 节 |
| 课程存在但 AI 页为空 | 是否按课程调用 assistant/load，文件是否只上传了但未 process，AI 和资料授权是否开启 |
| 作业重复或分数翻倍 | 同一重试是否复用了原键，GradePilot 是否未经预览又手动录入。不要为每项作业再创建一个独立截止日 |
| 手机显示日期早一天 | 是否把纯日期当 UTC 时间点转换，是否正确处理待办时区与全天排他结束日期 |
| 只在手机浏览器能登录 | 原生 HTTP、系统浏览器和 WebView 的会话并不自动共享。检查登录发生在哪个容器 |

<a id="accept"></a>

## 7. 开发顺序与验收

| 批次 | 交付范围 | 通过条件 |
|---|---|---|
| A · 最小互通 | 环境配置、邮箱登录、Cookie、今天、课程、作业、搜索 | iOS 与 Android 各用一个独立会话完成第 6 节，重启后可恢复有效会话，账号切换不串数据 |
| B · 核心学习 | 课表、日历、计时、计划、笔记、资源、成绩与毕业 | 跨午夜、跨夏令时、假期、锁屏恢复、重复提交、无成绩、拒绝权限均有测试 |
| C · 智能工具 | AI 导师、作业助手、成绩单、课堂录音、抽卡、模拟考、错题、GradePilot | AI 关闭时没有分析请求。模拟 403、503、断流和 OCR 错误。成绩单确认前课程数不变 |
| D · 长期规划 | 大学申请、奖学金、档案、成就、家长端 | 两端编辑同一申请验证 409，刷新后核对最终版本。家长只看到获授权字段，撤销后新请求无法读取 |
| E · 发布 | 原生 OAuth、推送、离线缓存、隐私与真机回归 | 安卓与 iOS 真机分别验收。断网、恢复、退出、撤销授权、系统字号放大和深浅色切换通过。发布包无测试 IP、私钥和全局明文例外 |

设计交付至少包含 360 和 390 逻辑宽度的中英文首页、课程详情、作业编辑、日历、计时、录音、成绩单确认、家长授权和错误页。开发交付包含环境变量样例、安装运行说明、接口封装、测试账号准备步骤及双端互通的测试记录。未经真机验证的能力单独标记。

## 8. 仓库入口

- [启动与环境](development-environment.md) · [端口选择](../scripts/lib/dev-server.ts) · [部署说明](../README.md)
- [通用 API](../src/app/api/%5B...path%5D/route.ts) · [登录和会话](../src/server/auth.ts) · [网页请求客户端](../src/lib/store.tsx)
- [基础实体与校验](../src/lib/model.ts) · [学生工具字段与算法](../src/lib/student.ts) · [写入和删除规则](../src/server/mutations.ts)
- [课程学习](../src/server/assistant.ts) · [测验动作](../src/server/practice.ts) · [流式导师](../src/server/ai.ts) · [学生工具接口](../src/app/api/student/route.ts)
- [GradePilot 契约](../src/lib/gradepilot.ts) · [成绩算法](../src/lib/gradepilot-engine.ts) · [排程](../src/lib/calendar-planner.ts)
- [家长接口](../src/app/api/family/route.ts) · [Classroom](../src/app/api/classroom/route.ts) · [Web Push](../src/app/api/push/route.ts)
- [学生工具端到端测试](../tests/e2e/student.spec.ts) · [网站业务测试](../tests/e2e/workspace.spec.ts)
