import bcrypt from 'bcryptjs';
import { query } from '../db/pool.js';
import { env } from '../config/env.js';
import { AppError, ok } from '../utils/http.js';
import { hashPassword, getPasswordPolicy, validatePasswordPolicy } from '../utils/password.js';

// 统一账户模型：登录校验、当前用户信息与改密均基于 accounts 表
export async function login(req, res) {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    throw new AppError('INVALID_CREDENTIALS', '用户名或密码不能为空', 422);
  }
  const result = await query(
    `SELECT id, username, password_hash, role_code, employee_no, name, department, employment_status,
            enabled, must_change_password
     FROM accounts WHERE username = $1`,
    [username.trim()]
  );
  const account = result.rows[0];
  if (!account || !account.enabled || !(await bcrypt.compare(password, account.password_hash))) {
    throw new AppError('INVALID_CREDENTIALS', '用户名或密码错误', 401);
  }
  await new Promise((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
  req.session.userId = account.id;
  req.session.roleCode = account.role_code;
  req.session.employeeId = account.id;
  await new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));
  await query('UPDATE accounts SET last_login_at = NOW() WHERE id = $1', [account.id]);
  return ok(res, {
    user: {
      id: account.id,
      username: account.username,
      role: account.role_code,
      employeeId: account.id,
      employeeNo: account.employee_no,
      name: account.name,
      enabled: account.enabled,
      mustChangePassword: account.must_change_password
    }
  }, '登录成功');
}

export async function logout(req, res) {
  await new Promise((resolve, reject) => {
    if (!req.session) return resolve();
    req.session.destroy(err => err ? reject(err) : resolve());
  });
  res.clearCookie(env.SESSION_NAME);
  return ok(res, null, '已退出登录');
}

export async function me(req, res) {
  const u = req.currentUser;
  if (!u) return ok(res, null);
  return ok(res, {
    id: u.id,
    username: u.username,
    role: u.role_code,
    employeeId: u.id,
    employeeNo: u.employee_no,
    employeeName: u.name,
    name: u.name,
    department: u.department,
    employmentStatus: u.employment_status,
    enabled: u.enabled,
    mustChangePassword: u.must_change_password
  });
}

export async function passwordPolicy(_req, res) {
  return ok(res, getPasswordPolicy());
}

export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword) throw new AppError('PASSWORD_REQUIRED', '请输入原密码和新密码', 422);
  validatePasswordPolicy(newPassword, { label: '新密码' });
  const r = await query(`SELECT password_hash FROM accounts WHERE id=$1`, [req.currentUser.id]);
  if (!r.rowCount) throw new AppError('ACCOUNT_NOT_FOUND', '账号不存在', 404);
  if (!(await bcrypt.compare(currentPassword, r.rows[0].password_hash))) {
    throw new AppError('CURRENT_PASSWORD_INVALID', '原密码错误', 422);
  }
  await query(`UPDATE accounts SET password_hash=$1,must_change_password=false,updated_at=NOW() WHERE id=$2`, [await hashPassword(newPassword), req.currentUser.id]);
  return ok(res, null, '密码修改成功');
}
