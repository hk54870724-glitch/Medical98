import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { AppError } from './http.js';

export async function hashPassword(plainText) {
  if (typeof plainText !== 'string' || !plainText) throw new Error('Password is required');
  if (Buffer.byteLength(plainText, 'utf8') > 72) throw new Error('Password exceeds bcrypt 72-byte limit');
  return bcrypt.hash(plainText, 12);
}

export function verifyPassword(plainText, hash) {
  return bcrypt.compare(plainText, hash);
}

// 当前密码策略：默认仅校验最小长度（8 位），可配置开启强密码（大写+小写+数字）
export function getPasswordPolicy() {
  return {
    minLength: env.PASSWORD_MIN_LENGTH,
    requireComplexity: env.PASSWORD_REQUIRE_COMPLEXITY === true
  };
}

export function describePasswordPolicy(label = '密码', policy = getPasswordPolicy()) {
  return policy.requireComplexity
    ? `${label}至少${policy.minLength}位，且必须同时包含大写字母、小写字母和数字`
    : `${label}至少${policy.minLength}位`;
}

export function validatePasswordPolicy(plainText, { label = '密码', minLength, requireComplexity } = {}) {
  const policy = getPasswordPolicy();
  const min = minLength ?? policy.minLength;
  const complex = requireComplexity ?? policy.requireComplexity;
  const text = String(plainText ?? '');
  if (text.length < min) {
    const msg = complex
      ? `${label}至少${min}位，且必须同时包含大写字母、小写字母和数字`
      : `${label}至少${min}位`;
    throw new AppError('PASSWORD_TOO_SHORT', msg, 422);
  }
  if (Buffer.byteLength(text, 'utf8') > 72) {
    throw new AppError('PASSWORD_TOO_LONG', `${label}不能超过72字节`, 422);
  }
  if (complex && (!/[A-Z]/.test(text) || !/[a-z]/.test(text) || !/\d/.test(text))) {
    throw new AppError('PASSWORD_COMPLEXITY', `${label}必须同时包含大写字母、小写字母和数字`, 422);
  }
  return text;
}
