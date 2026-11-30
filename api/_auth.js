import { createClient } from '@supabase/supabase-js';

export function adminClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Server chưa cấu hình Supabase.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function requireUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return { error: 'Vui lòng đăng nhập.', status: 401 };
  const supabase = adminClient();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return { error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.', status: 401 };
  const { data: roleRow, error: roleError } = await supabase
    .from('user_roles').select('role').eq('user_id', data.user.id).maybeSingle();
  if (roleError || !roleRow) return { error: 'Tài khoản chưa được khởi tạo quyền. Vui lòng liên hệ Admin.', status: 403 };
  return { supabase, user: data.user, role: roleRow.role };
}

export function isAdmin(ctx) { return ctx?.role === 'admin'; }
export function jsonError(res, status, error) { return res.status(status).json({ error }); }
