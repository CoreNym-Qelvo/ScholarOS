import type { Profile } from "./model";

export type Locale = Profile["locale"];
export const languageCookie = "ossd-language";
export const languageName = (locale: Locale) => locale === "zh" ? "zh-CN" : "en";

export function syncLanguage(locale: Locale) {
  document.documentElement.lang = languageName(locale);
  document.cookie = `${languageCookie}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

const errorMessages: Record<string, string> = {
  "Email or password is incorrect.": "邮箱或密码不正确。",
  "This email is already registered.": "该邮箱已注册。",
  "User already registered": "该邮箱已注册。",
  "This password reset link is invalid or expired.": "重置链接无效或已过期。",
  "Please try again in 15 minutes.": "请在 15 分钟后重试。",
  "Email not confirmed": "请先验证邮箱。",
  "Email rate limit exceeded": "验证邮件发送过于频繁，请稍后重试。",
  "Sign in to continue.": "请重新登录后继续。",
  "Sign-in service unavailable.": "登录服务暂时不可用，请稍后重试。",
  "Account deletion failed. Please retry.": "账户删除失败，请重试。",
  "Account has already been updated.": "账户已更新，请刷新页面。",
  "Failed to fetch": "网络连接失败，请重试。",
  "Record not found.": "找不到这条记录，请刷新页面。",
  "Enter four semesters with credit targets from 0 to 30.": "请为四个学期分别填写 0 到 30 之间的目标学分。",
  "Choose at least one course for each semester with a credit target.": "目标学分大于 0 的学期至少要选一门课。",
  "A semester with zero target credits must have no courses.": "目标为 0 学分时，请移除该学期的课程或调整目标。",
  "Check the selected courses and their credit values.": "请检查所选课程及其学分。",
  "Each course code can only appear once in the semester plan.": "同一个课程代码在四个学期中只能选择一次。",
  "Dropped courses cannot be added to the semester plan.": "已退课的课程无法加入学期规划。",
  "This course code already exists. Select the existing course.": "该课程代码已存在，请从我的课程中选择。",
  "Continue from academic setup before saving your semester plan.": "请先完成学业资料步骤，再保存学期规划。",
  "Use the semester planner to update your plan.": "请在学期规划中更新计划。",
  "Choose an image file.": "请选择图片文件。",
  "A note cannot be its own parent.": "笔记不能作为自己的上级笔记。",
  "Unknown graduation pathway.": "找不到所选的毕业方案。",
  "Unknown graduation requirement.": "找不到这项毕业要求。",
  "Only credit requirements accept courses.": "只有学分要求可以关联课程。",
  "A course can only count toward one credit group.": "一门课程只能计入一个学分组。",
  "Requirement already recorded.": "这项毕业要求已有记录。",
  "Total assessment weight would exceed 100%.": "评分项目总权重不能超过 100%。",
  "Start a new conversation to switch courses.": "切换课程前请新建对话。",
  "Study duration must be at least one second.": "学习时长至少为 1 秒。",
  "Please confirm sessions longer than 8 hours.": "请确认超过 8 小时的学习记录。",
  "Enter both start and end time.": "请填写开始和结束时间。",
  "Study sessions cannot end in the future.": "学习结束时间不能晚于现在。",
  "This study session was already recorded.": "这段学习时间已有记录。",
  "A study session is already in progress.": "已有学习计时正在进行。",
  "Session already completed.": "这次学习计时已结束。",
  "Request is too large.": "内容过大，请缩减后重试。",
  "Unsupported file. Choose a valid PDF, DOCX, PPTX, UTF-8 TXT, PNG, JPEG, GIF or WebP.": "请选择有效的 PDF、DOCX、PPTX、UTF-8 TXT、PNG、JPEG、GIF 或 WebP 文件。",
  "Unable to upload to private storage.": "无法上传到私有存储，请重试。",
  "Unable to delete the file. Please retry.": "文件删除失败，请重试。",
  "Invalid file upload.": "文件上传无效，请重新选择。",
  "Choose a file first.": "请先选择文件。",
  "Unable to read private storage.": "无法读取私有存储。",
  "Service unavailable. Check the server configuration and try again.": "服务暂时不可用，请检查服务器配置后重试。",
};

export function requestError(message: string, status?: number) {
  if (!document.documentElement.lang.startsWith("zh")) return new Error(message);
  const size = message.match(/^Upload a non-empty file under ([\d.]+) MB\.$/);
  if (size) return new Error(`请上传小于 ${size[1]} MB 的非空文件。`);
  if (Object.hasOwn(errorMessages, message)) return new Error(errorMessages[message]);
  return new Error(status === 422 ? "请检查填写的内容后重试。" : "操作失败，请稍后重试。");
}
