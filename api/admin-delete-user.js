import { requireUser, isAdmin, jsonError } from './_auth.js';

function isMissingRelationOrColumn(error) {
  return ['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error?.code);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return jsonError(res, 405, 'Method not allowed');

  const ctx = await requireUser(req);
  if (ctx.error) return jsonError(res, ctx.status, ctx.error);
  if (!isAdmin(ctx)) return jsonError(res, 403, 'Chỉ Admin được xóa tài khoản.');

  const targetId = String(req.body?.userId || '').trim();
  if (!targetId) return jsonError(res, 400, 'Thiếu ID tài khoản cần xóa.');
  if (targetId === ctx.user.id) return jsonError(res, 400, 'Không thể tự xóa tài khoản đang đăng nhập.');

  const { supabase } = ctx;
  try {
    // Remove optional application profile records where present. Schemas vary,
    // so support both common foreign-key column names and absent tables.
    for (const table of ['profiles', 'users']) {
      for (const column of ['user_id', 'id']) {
        const { error } = await supabase.from(table).delete().eq(column, targetId);
        if (error && !isMissingRelationOrColumn(error)) throw error;
      }
    }

    const { error: roleError } = await supabase.from('user_roles').delete().eq('user_id', targetId);
    if (roleError) throw roleError;

    const { error: deleteError } = await supabase.auth.admin.deleteUser(targetId);
    if (deleteError) throw deleteError;
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('admin delete user error:', err?.message || err);
    return jsonError(res, 500, 'Không thể xóa tài khoản. Vui lòng thử lại.');
  }
}
