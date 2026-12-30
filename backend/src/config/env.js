import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  DATABASE_URL: z.string().min(1),
  PGSSL: z.enum(['true', 'false']).default('false'),
  PGPOOL_MAX: z.coerce.number().int().positive().max(100).default(10),
  SESSION_SECRET: z.string().min(32),
  SESSION_NAME: z.string().default('medical_reimbursement.sid'),
  SESSION_MAX_AGE_MS: z.coerce.number().int().positive().default(7200000),
  SESSION_SECURE: z.enum(['true', 'false']).default('false'),
  SESSION_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  // 票据文件存储根目录：默认 files（相对项目主目录解析，即 <主目录>/files）；
  // 也可填相对项目主目录的路径或绝对路径，详见 utils/storage.js
  FILE_STORAGE_ROOT: z.string().trim().default('files'),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().max(200).default(20),
  DEFAULT_ADMIN_USERNAME: z.string().default('admin'),
  DEFAULT_ADMIN_PASSWORD: z.string().min(8).default('admin123'),
  DEFAULT_FINANCE_USERNAME: z.string().default('finance01'),
  DEFAULT_FINANCE_PASSWORD: z.string().min(8).default('finance123'),
  // 员工账号默认初始密码（CSV 导入/历史员工补建账号时使用，首次登录强制改密）
  DEFAULT_EMPLOYEE_PASSWORD: z.string().min(8).default('12345678'),
  // 密码强度可选项：默认只要求最小长度（默认 8 位，不要求大小写/数字组合）；
  // 设为 true 时额外要求同时包含大写字母、小写字母和数字。
  PASSWORD_MIN_LENGTH: z.coerce.number().int().min(1).max(72).default(8),
  PASSWORD_REQUIRE_COMPLEXITY: z.enum(['true', 'false']).default('false').transform(v => v === 'true')
});

export const env = envSchema.parse(process.env);
