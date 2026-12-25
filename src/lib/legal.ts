import { appName } from "./brand";
import type { Locale } from "./language";

export const legalUpdated = { en: "December 24, 2026", zh: "2026年12月24日" };

export const legalTitles = {
  privacy: { en: "Privacy Policy", zh: "隐私协议" },
  terms: { en: "Terms of Use", zh: "用户协议" },
} as const;

export type LegalKind = keyof typeof legalTitles;

export type LegalSection = { title: string; paragraphs: string[]; items?: string[] };

const privacyEn: LegalSection[] = [
  {
    title: "1. Who this policy covers",
    paragraphs: [
      `This Privacy Policy explains how ${appName} handles personal information when you use this website and workspace. ${appName} is a high-school academic workspace for courses, assignments, grades, calendars, study tracking, notes, files, graduation progress, GradePilot, and optional AI learning tools.`,
      "This policy covers the ScholarOS website at https://scholaros.thisiswang.me and the ScholarOS iPhone app when it connects to this server. For help with your data, contact ScholarOS at dannio.nex@hotmail.com.",
    ],
  },
  {
    title: "2. Information we collect",
    paragraphs: ["We collect information you provide and information created while you use the workspace."],
    items: [
      "Account details: email address, password hash for email registration, display name, first and last name, date of birth, age at registration, and school enrollment date.",
      "Google sign-in details, if you choose Google: the Google account identifier and verified email. ScholarOS does not copy the Google account name into your profile; you enter your own name during registration.",
      "Profile and preferences: avatar, time zone, language, theme, reminder settings, and academic profile details such as school name, school type, school website, program, current grade, expected graduation date, and study goals.",
      "Academic records you enter: courses, assignments, grades, calendar events, study sessions, plans, notes, graduation records, GradePilot assessments, goals, and related history.",
      "Files you upload, including course materials, images, and other resources, plus text extracted from those files when you use learning features.",
      "Optional AI activity, only after you enable the matching consent in Settings: questions, selected materials or notes, GradePilot data, and graduation or semester-plan data sent to the configured AI provider.",
      "Optional Google Calendar connection data, including an encrypted refresh token and the events needed to sync the dedicated ScholarOS calendar.",
      "Technical data needed to run the service: session cookies, language cookies, authentication cookies, and basic request information used for security, rate limits, and admin audit logs.",
    ],
  },
  {
    title: "3. Guest access",
    paragraphs: [
      "Guest mode stores your academic records on the ScholarOS server without an email address. Signing out can leave you unable to access or delete those records. Before signing out, register to keep your work or delete your guest account in Settings.",
    ],
  },
  {
    title: "4. How we use information",
    paragraphs: ["We use this information to:"],
    items: [
      "Create and secure your account, keep you signed in, and send account emails such as verification, password reset, and optional calendar reminders.",
      "Provide the academic workspace, calculate grades and graduation progress, and remember your settings.",
      "Process uploaded files for preview, search, and optional AI Learning features.",
      "Run optional AI features only when you turn on the related consent and an administrator has configured a provider.",
      "Sync calendar events if you connect Google Calendar.",
      "Protect the service, investigate abuse, and let administrators manage accounts, AI providers, usage, and audit logs.",
    ],
  },
  {
    title: "5. AI processing",
    paragraphs: [
      "AI features are off until you enable them. Settings → AI lets you allow questions to be sent to the AI provider, share selected study materials and notes, allow GradePilot grade analysis, and allow the Graduation Advisor to use grades, graduation progress, and semester plans.",
      "When a feature is enabled, the relevant content is sent to the AI provider configured by an administrator. That provider processes the content under its own terms. Usage logs record the user, provider, model, task, timing, and status. They do not store API keys, raw prompts, conversation bodies, or full material text.",
      "Student tools send selected text, including drafts and report card rows, when you request analysis. OCR can send scans and images during upload. Lecture recordings stay in the browser tab unless you download them. Browser speech recognition may send audio to its provider. Get permission from participants before recording.",
      "You can turn AI consent off at any time. Features that need a disabled consent will stop sending that data.",
    ],
  },
  {
    title: "6. Google user data access and use",
    paragraphs: [
      "Sign in with Google uses OpenID Connect (openid and email) with your personal Google account. We read the Google account identifier and verified email to locate, create or link your ScholarOS account and authenticate you. This personal account remains your OSSD Hub identity and may be a personal Gmail account or a Google Workspace account. You can also register with email without granting Google access.",
      "Google Calendar. Web sign-in also requests calendar.app.created so we can create a dedicated ScholarOS calendar and read, add, update and remove its events. Calendar sync uses the personal Google account used for sign-in. We exchange event IDs, titles, dates, times and descriptions with Google to synchronize your schedule and deadlines. We store the calendar ID, event mappings, sync status and changes imported into your workspace. This permission does not give us access to your primary calendar.",
      "Google Classroom. When you connect Classroom separately with a Google account (which may be your personal account or another account, personal Gmail or Google Workspace), we request read-only access to list active courses (classroom.courses.readonly), read your coursework (classroom.coursework.me.readonly), read course materials (classroom.courseworkmaterials.readonly) and read your own submissions and assigned grades (classroom.student-submissions.me.readonly). You choose which courses to match. We use identifiers, titles, descriptions, due dates and Classroom links to create or update assignments and notes. We also store course state, assignment work type, submission state, late status, points and assigned grade as read-only Classroom information. Your local assignment progress and grades are not changed. We do not modify Classroom or request Google Drive access.",
    ],
  },
  {
    title: "6.1 Google OAuth permissions",
    paragraphs: ["Each permission sets a limit on access. The Google consent screen shows which permissions apply to your sign-in or connection. Here is what ScholarOS does with each one."],
    items: [
      "calendar.app.created — Create secondary Google calendars and view, create, change and delete events on calendars created by this app. ScholarOS uses this access to keep your dedicated calendar and academic deadlines in sync.",
      "classroom.courses.readonly — View your Google Classroom courses. We read active course names and IDs so you can match a class to a ScholarOS course.",
      "classroom.student-submissions.me.readonly — View your own Google Classroom submissions and assigned grades. We show the submission state (for example turned in or returned), late status and assigned grade as read-only information alongside the imported assignment. We do not change Classroom or your local grades.",
      "userinfo.email — Read your primary Google Account email address and verification status. We store the verified address to identify and link your account and prevent duplicate registrations.",
      "userinfo.profile — View basic profile details, including information you have made public. During native mobile registration, Google may supply a display name, given and family names and photo URL. We return these to the app for profile confirmation. We store the name you submit and do not automatically save the Google photo. Web sign-in does not request this additional scope.",
      "openid — Associate your sign-in with your Google identity. We store the unique Google subject identifier to recognize your account on future visits.",
      "classroom.coursework.me.readonly — Read coursework assigned to you and its grades. We import titles, descriptions, links, deadlines and points from the courses you select so you can track assignments.",
      "classroom.courseworkmaterials.readonly — Read course material posts. We use their titles, descriptions and links to organize study notes. We do not download attached Drive files.",
    ],
  },
  {
    title: "6.2 Google data storage and protection",
    paragraphs: [
      "At scholaros.thisiswang.me, HTTPS protects transfers. We store records in PostgreSQL on the application server, with account-level access controls. We encrypt the personal Calendar refresh token and the Google Classroom refresh token separately, along with each account's Google subject identifier and email. Access tokens are used only for Google API requests. We keep the sync credentials while connected. The server stores uploaded files outside the public website.",
    ],
  },
  {
    title: "6.3 Google data sharing and Limited Use",
    paragraphs: [
      "ScholarOS follows the Google API Services User Data Policy, including its Limited Use requirements. We use Google data to provide the features described here. Hosting and network providers process data to run the service. Imported records can appear in calendar sync or family views you enable. If you authorize AI processing and include imported content such as a Classroom note in a study request, the configured provider may receive that content to answer it. Google credentials are never included in AI requests.",
      "We do not sell Google data, use it for ads, credit decisions or training general-purpose AI models, or use Google APIs to create or distribute non-consensual intimate imagery. We restrict human access to Google data to cases where you consent to specific assistance, security investigations or legal obligations.",
    ],
  },
  {
    title: "6.4 Google data retention and deletion",
    paragraphs: [
      "We keep the Google account ID and verified email while your ScholarOS account exists. We retain imported Classroom notes, assignments and synced events until you delete the records or your account. Disconnecting the Google Classroom account stops future Classroom synchronization and removes its stored credentials, but keeps imported assignments and notes. Replacing the Google Classroom account does not change your personal OSSD Hub identity.",
      "Disconnect Calendar in Settings → Integrations → Google Services or Calendar settings, and Classroom under Integrations. Each service has its own encrypted token. You can also revoke ScholarOS access in your Google Account. Revocation alone does not erase imported copies. Delete individual notes, assignments or events in ScholarOS, or use Settings → Profile → Delete account to remove your account, Google identity links, tokens and associated records. The original Classroom content and existing copies in Google Calendar remain under your Google account controls. For help, email dannio.nex@hotmail.com.",
    ],
  },
  {
    title: "7. Cookies",
    paragraphs: [
      "We use a session cookie for up to 30 days and remember your language choice for up to one year. Google web sign-in uses a 10-minute security cookie to validate the return from Google. If registration is incomplete, an encrypted cookie can hold the pending Google identity and calendar authorization for up to 30 minutes.",
    ],
  },
  {
    title: "8. Data storage and protection",
    paragraphs: [
      "ScholarOS stores account and academic records in PostgreSQL. The server checks workspace ownership and applies database access policies. Uploaded files are kept in private server storage. The iPhone app uses the device Keychain for session credentials and can keep an encrypted workspace cache for offline viewing.",
      "Passwords are not stored in plain text. Provider API keys and Google refresh tokens are encrypted at rest. No method of storage or transmission is completely secure, and the operator should keep the server, backups, and secrets protected.",
    ],
  },
  {
    title: "9. Data sharing and third parties",
    paragraphs: [
      "We do not sell personal information. Information is shared only as needed to run the service:",
    ],
    items: [
      "Cloudflare routes and protects HTTPS traffic and processes network details such as IP addresses and request information. Our server host provides the infrastructure for the application, database and private files.",
      "With an AI provider, only for features you enable.",
      "With Google for Calendar or Classroom if you connect them, using separate personal and Google Classroom authorizations. Calendar and Classroom credentials and mobile push tokens are encrypted on the server. Applications, backgrounds, preferences and study drafts sync across devices.",
      "Anyone with a family link can read the categories you select until you revoke it, issue a replacement or seven days pass. Revocation stops new requests and cannot erase copies already seen or saved.",
      "If you enable push, the server stores an encrypted browser subscription and sends generic class and assignment reminders via the browser push service.",
      "With administrators of this deployment, who can see account status, academic profile summaries, activity counts, AI usage statistics, and audit logs. Admin views are designed not to include private files, conversation bodies, or notes.",
      "If required by law, or to protect the service and its users.",
    ],
  },
  {
    title: "10. Data retention and deletion",
    paragraphs: [
      "Workspace data is kept while your account exists so the service can continue to show your records. You can delete individual courses, files, notes, and other records in the app.",
      "You can permanently delete your account from Settings → Profile. Deletion removes the account, files, and learning records associated with that account. Guest data can be lost when the guest session ends.",
    ],
  },
  {
    title: "11. Students and minors",
    paragraphs: [
      `${appName} is built for high-school study and may be used by people under 18. Registration asks for a date of birth so the profile can show age. If you are under 18, use the service with the knowledge of a parent, guardian, or school, as required where you live.`,
      "A parent, guardian, or school operator may contact the deployment operator to request access, correction, or deletion of a student’s information.",
    ],
  },
  {
    title: "12. Your choices",
    paragraphs: [
      "You can review and update profile information in Settings, change AI and reminder consents, connect or disconnect the personal Google Calendar and the Google Classroom account, and delete your account. You can also ask the deployment operator to help with access, correction, or deletion if you cannot complete those steps yourself.",
    ],
  },
  {
    title: "13. Changes",
    paragraphs: [
      "We publish changes here with a revised date. If a new feature requires additional Google access, we explain the purpose and request permission before accessing that data.",
    ],
  },
  {
    title: "14. Contact",
    paragraphs: [
      "Email dannio.nex@hotmail.com to request access, correction or deletion, or to report misuse. Identify the ScholarOS account and the request. Never send a password or Google token. We may need to confirm account ownership before making changes.",
    ],
  },
];

const privacyZh: LegalSection[] = [
  {
    title: "1. 适用范围",
    paragraphs: [
      `本隐私协议说明你使用本网站和工作区时，${appName} 如何处理个人信息。${appName} 是面向高中学习的学业工作区，用于管理课程、作业、成绩、日历、学习计时、笔记、资料、毕业进度、GradePilot，以及可选的 AI 学习功能。`,
      "本政策适用于 https://scholaros.thisiswang.me 网站和连接该服务器的 ScholarOS iPhone 应用。如需数据相关协助，请联系 ScholarOS，邮箱为 dannio.nex@hotmail.com。",
    ],
  },
  {
    title: "2. 我们收集的信息",
    paragraphs: ["我们会收集你主动提供的信息，以及你在使用工作区过程中产生的信息。"],
    items: [
      "账户信息：邮箱、邮箱注册时的密码哈希、昵称、姓名、出生日期、注册时的年龄和入学日期。",
      "如你选择谷歌登录：谷歌账户标识和已验证邮箱。ScholarOS 不会把谷歌账户上的名字写入资料；注册时需要你自己填写姓名。",
      "资料与偏好：头像、时区、语言、主题、提醒设置，以及学校名称、学校类型、学校网站、课程体系、当前年级、预计毕业日期和学习目标等学业资料。",
      "你录入的学业记录：课程、作业、成绩、日程、学习计时、计划、笔记、毕业记录、GradePilot 考核与目标及相关历史。",
      "你上传的文件，包括课程资料、图片和其他资源；使用学习功能时，还可能保存从这些文件中提取的文本。",
      "可选的 AI 活动：仅在你于设置中开启对应授权后，才会向已配置的 AI 服务商发送问题、选定的资料或笔记、GradePilot 数据，以及毕业或学期规划数据。",
      "可选的 Google 日历连接信息，包括加密保存的刷新令牌，以及同步专用 ScholarOS 日历所需的日程。",
      "运行服务所需的技术信息：会话 Cookie、语言 Cookie、认证 Cookie，以及用于安全、频率限制和管理员审计日志的基本请求信息。",
    ],
  },
  {
    title: "3. 访客使用",
    paragraphs: [
      "访客模式下，学业数据保存在 ScholarOS 服务器上，不绑定邮箱。退出后你可能无法再次访问或删除这些记录。退出前，请注册账户保留数据，或在设置中删除访客账户。",
    ],
  },
  {
    title: "4. 信息用途",
    paragraphs: ["我们使用这些信息来："],
    items: [
      "创建并保护账户、保持登录状态，并发送验证、重置密码以及可选的日历提醒邮件。",
      "提供学业工作区，计算成绩和毕业进度，并记住你的设置。",
      "处理上传文件，用于预览、检索和可选的 AI 学习功能。",
      "仅在你开启对应授权且管理员已配置服务商时，运行可选的 AI 功能。",
      "在你连接 Google 日历后同步日程。",
      "保护服务、调查滥用行为，并让管理员管理账户、AI 服务商、用量和审计日志。",
    ],
  },
  {
    title: "5. AI 处理",
    paragraphs: [
      "AI 功能默认关闭。你可以在“设置 → AI”中允许向 AI 服务商发送问题、共享选定的资料和笔记、允许 GradePilot 成绩分析，以及允许毕业顾问使用成绩、毕业进度和学期规划。",
      "功能开启后，相关内容会发送给管理员配置的 AI 服务商，并由该服务商按其自身条款处理。用量日志会记录用户、服务商、模型、任务、时间和状态，不会保存 API 密钥、原始提示词、对话正文或完整资料文本。",
      "学生工具箱在你请求分析时发送选定的文字，包括草稿和成绩单内容。上传时，文字识别可能发送扫描页和图片。录音文件保留在浏览器标签页中，可自行下载。浏览器语音识别可能向其服务商发送音频，录音前请取得参与者同意。",
      "你可以随时关闭 AI 授权。需要该授权的功能将停止发送相应数据。",
    ],
  },
  {
    title: "6. Google 用户数据的访问和用途",
    paragraphs: [
      "Google 登录使用 OpenID Connect（openid 和 email）。我们读取 Google 账户标识和经验证的邮箱，用于识别、创建、关联和验证 ScholarOS 账户。关联保留至账户删除。该个人账号可以是个人 Gmail 账号或 Google Workspace 账号。你也可以使用邮箱注册，无需授权 Google。",
      "网页版 Google 登录同时申请 calendar.app.created 权限，用于创建 ScholarOS 专用日历，读取、新增、更新和删除其中的日程。我们与 Google 交换日程标识、标题、日期、时间和说明，以同步课表和截止日期。我们保存日历标识、日程对应关系、同步状态和导入工作区的变更。此权限无法访问你的主日历。",
      "Google Classroom 使用独立的 Google 账号另行连接，可以使用与登录和日历相同的个人账号或任意其他 Google 账号，不要求 Workspace 账号。我们以只读方式列出在读课程（classroom.courses.readonly）、读取你的课程作业（classroom.coursework.me.readonly）、课程材料（classroom.courseworkmaterials.readonly）及你本人的提交记录和教师给分（classroom.student-submissions.me.readonly）。你选择匹配的课程后，我们使用标识、标题、说明、截止日期和课堂链接创建或更新作业与笔记，并只读保存课程状态、作业类型、提交状态、是否迟交、分值和教师给分。不会改动本地作业进度或本地成绩，也不会修改 Google 课堂或申请 Google 云端硬盘权限。",
    ],
  },
  {
    title: "6.1 Google OAuth 权限明细",
    paragraphs: ["每项权限限定了应用可以访问的数据范围。登录或连接服务时，请以 Google 授权页面显示的权限为准。以下说明 ScholarOS 如何使用各项权限。"],
    items: [
      "calendar.app.created — 创建 Google 辅助日历，并在本应用创建的日历中查看、创建、更改和删除活动，用于同步专用日历中的学业日程与截止日期。",
      "classroom.courses.readonly — 查看你加入的 Google 课堂学习班。我们读取在读课程名称和标识，供你将学习班与 ScholarOS 课程匹配。",
      "classroom.student-submissions.me.readonly — 查看你本人的 Google 课堂提交记录和教师给分。我们在导入的作业旁只读显示提交状态（例如已提交、已批改）、是否迟交和得分，不修改 Google 课堂，也不改动你的本地成绩。",
      "userinfo.email — 查看 Google 账户的主电子邮件地址及其验证状态。我们保存已验证的邮箱，用于识别和关联账户，避免重复注册。",
      "userinfo.profile — 查看基本个人资料，包括你已公开的信息。移动端原生注册时，Google 可能提供显示名称、姓、名和头像网址。我们将这些信息返回客户端供你确认，保存你提交的姓名，不自动保存 Google 头像。网页登录不额外申请此权限。",
      "openid — 将本次登录与你在 Google 的身份关联。我们保存 Google 提供的唯一用户标识，方便下次登录时识别账户。",
      "classroom.coursework.me.readonly — 只读访问分配给你的课程作业及成绩，从选定的课程中导入标题、说明、链接、截止时间和分值，便于跟进作业。",
      "classroom.courseworkmaterials.readonly — 只读访问课程材料帖子，使用标题、说明和链接整理学习笔记，不下载附带的云端硬盘文件。",
    ],
  },
  {
    title: "6.2 Google 数据存储与保护",
    paragraphs: [
      "scholaros.thisiswang.me 使用 HTTPS 传输数据，记录保存在应用服务器的 PostgreSQL 数据库中，按账户控制访问。个人 Google 日历与 Google 课堂的刷新令牌分别加密保存，并记录各自的 Google 用户标识和邮箱；断开连接时移除。访问令牌仅用于请求 Google API。上传文件存放在非公开目录。",
    ],
  },
  {
    title: "6.3 Google 数据共享与有限使用",
    paragraphs: [
      "ScholarOS 遵守 Google API 服务用户数据政策及其有限使用要求。我们仅为上述功能使用 Google 数据。托管和网络服务商为运行服务处理数据。导入的记录可能出现在你开启的日历同步或家庭共享视图中。如果你授权 AI 处理，并在学习请求中包含导入的课堂笔记等内容，配置的服务商可能收到这些内容用于回答。我们不会将 Google 凭据发送给 AI。",
      "我们不出售 Google 数据，不将其用于广告、信用决策或训练通用 AI 模型，也不使用 Google API 生成或传播未经当事人同意的私密影像。只有在你同意针对特定问题提供协助、调查安全事件或履行法律义务时，才允许人工访问 Google 数据。",
    ],
  },
  {
    title: "6.4 Google 数据保留与删除",
    paragraphs: [
      "只要 ScholarOS 账户存在，我们就保留关联的 Google 账户标识和已验证邮箱。导入的课堂笔记、作业及同步的日程保留至你删除相关记录或账户。断开 Google 课堂账号会停止后续 Google 课堂同步并移除其保存的凭据，但会保留已导入的作业和笔记；更换 Google 课堂账号不会改变你的个人 OSSD Hub 身份。",
      "在“设置 → 集成 → Google 服务”或日历设置中可断开 Google 日历，在集成中可断开 Google 课堂。两个服务分别保存加密令牌。你也可以在 Google 账户中撤销 ScholarOS 的权限。撤销不会自动删除已导入的副本。你可以逐项删除笔记、作业和日程，或在“设置 → 个人资料 → 删除账户”中删除账户、Google 身份关联、令牌及关联记录。Google 课堂原始内容和 Google 日历中已有的副本仍由你的 Google 账户管理。如需协助，请联系 dannio.nex@hotmail.com。",
    ],
  },
  {
    title: "7. Cookie",
    paragraphs: [
      "登录会话 Cookie 最长保留 30 天，语言偏好最长保留一年。网页版 Google 登录使用有效期 10 分钟的安全 Cookie 校验回调。注册尚未完成时，加密 Cookie 可暂存待关联的 Google 身份和日历授权，最长 30 分钟。",
    ],
  },
  {
    title: "8. 存储与安全",
    paragraphs: [
      "ScholarOS 将账户和学业记录保存在 PostgreSQL 中。服务器校验工作区归属，数据库执行访问控制策略。上传文件保存在服务器私有目录。iPhone 应用通过设备钥匙串保存会话凭据，并可保留加密的工作区缓存供离线查看。",
      "密码不会以明文保存。服务商 API 密钥和 Google 刷新令牌会加密存储。任何存储或传输方式都无法保证绝对安全，运营者应妥善保护服务器、备份和密钥。",
    ],
  },
  {
    title: "9. 信息共享",
    paragraphs: ["我们不会出售个人信息。仅在运行服务所必需时共享信息："],
    items: [
      "Cloudflare 转发和保护 HTTPS 流量，处理 IP 地址和请求信息等网络数据。服务器托管商为应用、数据库及私有文件提供基础设施。",
      "仅针对你开启的功能，与 AI 服务商共享。",
      "连接 Google 日历或 Google 课堂后，相关信息与 Google 共享；两者使用独立的个人账号和 Google 课堂授权。日历与课堂授权凭据及移动推送令牌在服务端加密保存。申请、背景、偏好和学习草稿随账号同步。",
      "持有家长链接的人可读取你选择的类别，直至撤销、重新授权或七天到期。撤销阻止新的读取，无法收回已查看或保存的副本。",
      "开启推送后，服务器加密保存浏览器订阅信息，并通过浏览器推送服务发送不含课程和作业名称的提醒。",
      "与本部署的管理员共享。管理员可查看账户状态、学业资料摘要、活动计数、AI 用量统计和审计日志。管理后台的设计不包含私有文件、对话正文或笔记。",
      "在法律要求，或为保护服务及其用户时共享。",
    ],
  },
  {
    title: "10. 保存与删除",
    paragraphs: [
      "账户存在期间，工作区数据会一直保存，以便继续显示你的记录。你可以在应用中删除单门课程、文件、笔记和其他记录。",
      "你可以在“设置 → 个人资料”中永久删除账户。删除会移除该账户及其文件和学习记录。访客会话结束后，访客数据可能无法再访问。",
    ],
  },
  {
    title: "11. 学生与未成年人",
    paragraphs: [
      `${appName} 面向高中学习，未成年人也可能使用。注册时会要求填写出生日期，以便资料中显示年龄。如果你未满 18 岁，请在父母、监护人或学校知情的情况下使用本服务，并遵守你所在地的规定。`,
      "父母、监护人或学校运营者可以联系本部署的运营者，请求访问、更正或删除学生信息。",
    ],
  },
  {
    title: "12. 你的选择",
    paragraphs: [
      "你可以在设置中查看和更新个人资料，更改 AI 与提醒授权，连接或断开个人 Google 日历和 Google 课堂账号，并删除账户。如果无法自行完成这些操作，也可以请本部署的运营者协助访问、更正或删除。",
    ],
  },
  {
    title: "13. 协议更新",
    paragraphs: [
      "政策变更将在此公布并更新日期。新功能需要更多 Google 权限时，我们会在读取相关数据前说明用途并请求授权。",
    ],
  },
  {
    title: "14. 联系方式",
    paragraphs: [
      "如需访问、更正、删除数据或举报滥用，请发送邮件至 dannio.nex@hotmail.com，说明 ScholarOS 账户及请求事项。请勿发送密码或 Google 令牌。处理前我们可能需要核实账户归属。",
    ],
  },
];

const termsEn: LegalSection[] = [
  {
    title: "1. Agreement",
    paragraphs: [
      `These Terms of Use govern access to ${appName}. By creating an account, continuing as a guest, or otherwise using the service, you agree to these terms and to the Privacy Policy.`,
      "If you use the service for a student under 18, you confirm that a parent, guardian, or school permits that use where required.",
    ],
  },
  {
    title: "2. The service",
    paragraphs: [
      `${appName} provides tools to organize high-school academic work, including courses, assignments, grades, calendars, study tracking, notes, files, graduation tracking, GradePilot, and optional AI features.`,
      "The service is a personal study workspace. It is not a school information system, official transcript, or substitute for advice from a teacher, counselor, or school.",
    ],
  },
  {
    title: "3. Accounts",
    paragraphs: [
      "You must provide accurate registration information and keep your password confidential. You are responsible for activity under your account.",
      "Guest access, where offered, is temporary. Register if you want to keep guest work after signing out.",
      "Administrators may disable an account that violates these terms, creates a security risk, or is required to be restricted by the deployment operator.",
    ],
  },
  {
    title: "4. Your content",
    paragraphs: [
      "You keep ownership of the courses, notes, files, and other content you add. You grant the operator permission to store, process, and display that content solely to provide the service to you.",
      "You must have the right to upload the files and information you add, including school materials. Do not upload content that you are not allowed to use.",
    ],
  },
  {
    title: "5. Acceptable use",
    paragraphs: ["You agree not to:"],
    items: [
      "Create, request, edit, store or share intimate imagery of anyone without their consent, including AI-generated images or deepfakes, or use Google APIs for these purposes.",
      "Use the service for unlawful, harmful, or abusive purposes.",
      "Attempt to access another person’s account, files, or records.",
      "Interfere with the service, probe it for vulnerabilities without authorization, or overload it.",
      "Upload malware, or content that infringes others’ rights.",
      "Use AI or other features to cheat on assessed school work, or to generate work that you then present as your own when that is not allowed.",
    ],
  },
  {
    title: "6. Academic estimates and AI",
    paragraphs: [
      "Grade calculations, graduation checks, planners, and similar tools are estimates based on the information you enter and the rules configured in the workspace. Always confirm official requirements with your school.",
      "AI output can be incomplete or wrong. It is study support, not an official grade, academic decision, or professional advice. You remain responsible for how you use it.",
      "AI features run only when enabled in Settings and when an administrator has configured a provider.",
    ],
  },
  {
    title: "7. Third-party services",
    paragraphs: [
      "Optional features may use third-party services such as hosted authentication, email, AI providers, or Google Calendar. Those services have their own terms. The operator is not responsible for third-party outages or policies.",
    ],
  },
  {
    title: "8. Availability",
    paragraphs: [
      "The service is provided as available. Features may change, and the operator may suspend the service for maintenance, security, or operational reasons. Keep your own copies of important files and records.",
    ],
  },
  {
    title: "9. Suspension and ending use",
    paragraphs: [
      "You may stop using the service and delete your account from Settings. The operator may suspend or end access if these terms are violated or if the deployment is shut down.",
    ],
  },
  {
    title: "10. Disclaimers",
    paragraphs: [
      "To the extent permitted by law, the service is provided without warranties of uninterrupted operation, error-free calculations, or fitness for a particular academic result. Official school records and decisions remain with the school.",
    ],
  },
  {
    title: "11. Limitation of liability",
    paragraphs: [
      "To the extent permitted by law, the operator is not liable for lost data, missed deadlines, academic outcomes, or indirect damages arising from use of the service, except where liability cannot be limited.",
    ],
  },
  {
    title: "12. Changes",
    paragraphs: [
      "We may update these terms when the service changes. The date at the top of this page shows the latest revision. Continued use after an update means you accept the revised terms.",
    ],
  },
  {
    title: "13. Contact",
    paragraphs: [
      "Questions about these terms should be sent to the operator of this ScholarOS deployment.",
    ],
  },
];

const termsZh: LegalSection[] = [
  {
    title: "1. 协议接受",
    paragraphs: [
      `本用户协议适用于 ${appName}。创建账户、以访客身份继续，或以其他方式使用本服务，即表示你同意本协议和隐私协议。`,
      "如果未满 18 岁的学生使用本服务，你确认在需要时已获得父母、监护人或学校的许可。",
    ],
  },
  {
    title: "2. 服务内容",
    paragraphs: [
      `${appName} 提供高中学业整理工具，包括课程、作业、成绩、日历、学习计时、笔记、资料、毕业进度、GradePilot 和可选的 AI 功能。`,
      "本服务是个人学习工作区，不是学校信息系统或正式成绩单，也不能替代教师、升学顾问或学校的意见。",
    ],
  },
  {
    title: "3. 账户",
    paragraphs: [
      "你应提供真实的注册信息，并妥善保管密码。你对账户下的活动负责。",
      "如提供访客访问，该方式是临时的。如需在退出后保留访客记录，请先注册账户。",
      "如账户违反本协议、造成安全风险，或部署运营者需要限制访问，管理员可以停用该账户。",
    ],
  },
  {
    title: "4. 你的内容",
    paragraphs: [
      "你保留自己添加的课程、笔记、文件和其他内容的所有权。你授权运营者仅为向你提供服务而存储、处理和展示这些内容。",
      "你必须有权上传所添加的文件和信息，包括学校资料。请勿上传你无权使用的内容。",
    ],
  },
  {
    title: "5. 使用规范",
    paragraphs: ["你同意不会："],
    items: [
      "未经当事人同意制作、请求、编辑、保存或传播其私密影像，包括 AI 生成或深度伪造的影像，或为此使用 Google API。",
      "将本服务用于违法、有害或滥用目的。",
      "试图访问他人的账户、文件或记录。",
      "干扰服务运行、未经授权探测漏洞，或对服务造成过载。",
      "上传恶意软件，或侵犯他人权利的内容。",
      "使用 AI 或其他功能在考核作业中作弊，或在不被允许的情况下把生成内容当作自己的作业提交。",
    ],
  },
  {
    title: "6. 学业估算与 AI",
    paragraphs: [
      "成绩计算、毕业检查、规划工具等结果，是根据你录入的信息和工作区中的规则得出的估算。正式要求请始终向学校确认。",
      "AI 输出可能不完整或不准确。它只是学习辅助，不是正式成绩、学业决定或专业意见。你需要自行判断如何使用这些内容。",
      "仅当你在设置中开启 AI，且管理员已配置服务商时，AI 功能才会运行。",
    ],
  },
  {
    title: "7. 第三方服务",
    paragraphs: [
      "可选功能可能使用托管认证、邮件、AI 服务商或 Google 日历等第三方服务。这些服务适用其自身条款。运营者不对第三方中断或其政策负责。",
    ],
  },
  {
    title: "8. 服务可用性",
    paragraphs: [
      "本服务按可用状态提供。功能可能调整，运营者也可能因维护、安全或运营原因暂停服务。请自行备份重要文件和记录。",
    ],
  },
  {
    title: "9. 暂停与终止",
    paragraphs: [
      "你可以停止使用本服务，并在设置中删除账户。如违反本协议，或该部署停止运营，运营者可以暂停或终止访问。",
    ],
  },
  {
    title: "10. 免责声明",
    paragraphs: [
      "在法律允许的范围内，本服务不保证不间断运行、计算完全无误，或适合某一特定学业结果。正式学校记录和决定仍以学校为准。",
    ],
  },
  {
    title: "11. 责任限制",
    paragraphs: [
      "在法律允许的范围内，运营者不对因使用本服务导致的数据丢失、错过截止日期、学业结果或间接损失承担责任，但法律不得限制的责任除外。",
    ],
  },
  {
    title: "12. 协议更新",
    paragraphs: [
      "服务变化时，我们可能更新本协议。页面顶部的日期为最近修订日期。更新后继续使用，即表示你接受修订后的协议。",
    ],
  },
  {
    title: "13. 联系方式",
    paragraphs: [
      "如对本协议有疑问，请联系本 ScholarOS 部署的运营者。",
    ],
  },
];

const documents = {
  privacy: { en: privacyEn, zh: privacyZh },
  terms: { en: termsEn, zh: termsZh },
} as const;

export function legalDocument(kind: LegalKind, locale: Locale) {
  return documents[kind][locale];
}
