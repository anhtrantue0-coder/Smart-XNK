import { requireUser, isAdmin, jsonError } from './_auth.js';

const MAX_BODY = 2 * 1024 * 1024;
export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return jsonError(res, 405, 'Method not allowed');
  if (req.method === 'POST' && Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > MAX_BODY) return jsonError(res, 413, 'Dữ liệu gửi lên quá lớn.');

  // Kho chính sách HS chỉ đọc công khai; mọi thao tác ghi phải là Admin.
  if (req.method === 'GET' && req.query.type === 'policies') {
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) return jsonError(res, 503, 'Server chưa cấu hình Supabase.');
      const db = createClient(url, key, { auth: { persistSession: false } });
      const { data, error } = await db.from('hs_policies').select('*').order('updated_at', { ascending: false });
      if (error) throw error;
      return res.status(200).json({ data: data || [] });
    } catch { return jsonError(res, 500, 'Không tải được kho chính sách HS.'); }
  }

  const ctx = await requireUser(req);
  if (ctx.error) return jsonError(res, ctx.status, ctx.error);
  const { supabase, user, role } = ctx;
  try {
    if (req.method === 'GET') {
      if (req.query.type === 'me') return res.status(200).json({ user: { id: user.id, email: user.email }, role });
      if (req.query.type === 'shipments') {
        let query = supabase.from('shipments').select('*').order('updated_at', { ascending: false }).limit(200);
        if (!isAdmin(ctx)) query = query.eq('owner_id', user.id);
        const { data, error } = await query;
        if (error) throw error;
        return res.status(200).json({ data: data || [] });
      }
      return jsonError(res, 400, 'Loại dữ liệu không hợp lệ.');
    }

    const { action, payload = {} } = req.body || {};
    if (action === 'save_shipment') {
      if (!payload.id || !payload.fileNo || !payload.title) return jsonError(res, 400, 'Thiếu mã lô, số hồ sơ hoặc tên lô.');
      const { data: existing, error: lookupError } = await supabase.from('shipments').select('id,owner_id').eq('id', payload.id).maybeSingle();
      if (lookupError) throw lookupError;
      if (existing && !isAdmin(ctx) && existing.owner_id !== user.id) return jsonError(res, 403, 'Bạn không có quyền sửa lô hàng này.');
      if (existing && !existing.owner_id && !isAdmin(ctx)) return jsonError(res, 403, 'Lô hàng cũ chưa có chủ sở hữu. Vui lòng liên hệ Admin để tiếp nhận.');
      const row = {
        id: String(payload.id), file_no: String(payload.fileNo).slice(0, 200), title: String(payload.title).slice(0, 500),
        direction: payload.direction === 'EXPORT' ? 'EXPORT' : 'IMPORT', target_co: String(payload.targetCO || '').slice(0, 100),
        docs: payload.docs && typeof payload.docs === 'object' ? payload.docs : {},
        audit_results: Array.isArray(payload.auditResults) ? payload.auditResults : [],
        updated_at: new Date().toISOString()
      };
      if (!existing) row.owner_id = user.id;
      const { error } = await supabase.from('shipments').upsert(row);
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }
    if (action === 'delete_shipment') {
      if (!payload.id) return jsonError(res, 400, 'Thiếu mã lô hàng.');
      let query = supabase.from('shipments').delete().eq('id', payload.id);
      if (!isAdmin(ctx)) query = query.eq('owner_id', user.id);
      const { data, error } = await query.select('id');
      if (error) throw error;
      if (!data?.length) return jsonError(res, 404, 'Không tìm thấy lô hàng hoặc bạn không có quyền xóa.');
      return res.status(200).json({ ok: true });
    }

    if (action === 'list_users') {
      if (!isAdmin(ctx)) return jsonError(res, 403, 'Chỉ Admin được quản lý tài khoản.');
      const { data: usersData, error: usersError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 500 });
      if (usersError) throw usersError;
      const { data: roles, error: rolesError } = await supabase.from('user_roles').select('user_id,role,created_at');
      if (rolesError) throw rolesError;
      const roleMap = new Map((roles || []).map(r => [r.user_id, r]));
      return res.status(200).json({ data: (usersData.users || []).map(u => ({ id: u.id, email: u.email, confirmed: !!u.email_confirmed_at, created_at: u.created_at, role: roleMap.get(u.id)?.role || 'user' })) });
    }
    if (action === 'set_user_role') {
      if (!isAdmin(ctx)) return jsonError(res, 403, 'Chỉ Admin được phân quyền tài khoản.');
      const targetId = String(payload.userId || '');
      const nextRole = payload.role;
      if (!targetId || !['admin', 'user'].includes(nextRole)) return jsonError(res, 400, 'Thông tin phân quyền không hợp lệ.');
      if (targetId === user.id && nextRole !== 'admin') return jsonError(res, 400, 'Không thể tự hạ quyền Admin đang đăng nhập.');
      const { error } = await supabase.from('user_roles').upsert({ user_id: targetId, role: nextRole });
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }

    if (['upsert_policy', 'bulk_upsert_policies', 'delete_policy'].includes(action)) {
      if (!isAdmin(ctx)) return jsonError(res, 403, 'Chỉ Admin được quản lý kho chính sách HS.');
      if (action === 'upsert_policy') {
        const row = {
          hs_code: String(payload.hs_code || '').trim(), product_name: String(payload.product_name || '').trim(),
          direction: String(payload.direction || 'BOTH').toUpperCase(), required_docs: String(payload.required_docs || '').trim(),
          co_tariff: String(payload.co_tariff || ''), notes: String(payload.notes || ''), updated_at: new Date().toISOString()
        };
        if (!row.hs_code || !row.product_name || !row.required_docs) return jsonError(res, 400, 'Thiếu mã HS, tên mặt hàng hoặc giấy tờ yêu cầu.');
        // UI cũ có thể gửi ID pol_* không phải UUID. Ưu tiên tìm theo hs_code
        // để cập nhật bản ghi hiện có; nếu chưa có thì để PostgreSQL tự sinh UUID.
        const { data: existingPolicy, error: findPolicyError } = await supabase
          .from('hs_policies').select('id').eq('hs_code', row.hs_code).maybeSingle();
        if (findPolicyError) throw findPolicyError;
        if (existingPolicy?.id) row.id = existingPolicy.id;
        else if (payload.id && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(payload.id)) row.id = payload.id;
        const { error } = await supabase.from('hs_policies').upsert(row);
        if (error) throw error;
        return res.status(200).json({ ok: true });
      }
      if (action === 'bulk_upsert_policies') {
        if (!Array.isArray(payload.rows) || payload.rows.length > 5000) return jsonError(res, 400, 'File Excel không hợp lệ hoặc vượt quá 5.000 dòng.');
        const rows = payload.rows.map(r => ({
          hs_code: String(r.hs_code || '').trim(), product_name: String(r.product_name || '').trim(),
          direction: String(r.direction || 'BOTH').trim().toUpperCase(), required_docs: String(r.required_docs || '').trim(),
          co_tariff: String(r.co_tariff || '').trim(), notes: String(r.notes || '').trim(), updated_at: new Date().toISOString()
        })).filter(r => r.hs_code && r.product_name && r.required_docs);
        if (!rows.length) return jsonError(res, 400, 'Không có dòng dữ liệu hợp lệ.');
        let inserted = 0;
        for (const row of rows) {
          const { data: old, error: findError } = await supabase.from('hs_policies').select('id').eq('hs_code', row.hs_code).maybeSingle();
          if (findError) throw findError;
          if (old?.id) row.id = old.id;
          const { error } = await supabase.from('hs_policies').upsert(row);
          if (error) throw error;
          inserted++;
        }
        return res.status(200).json({ ok: true, count: inserted });
      }
      if (action === 'delete_policy') {
        if (!payload.id) return jsonError(res, 400, 'Thiếu ID chính sách.');
        const { error } = await supabase.from('hs_policies').delete().eq('id', payload.id);
        if (error) throw error;
        return res.status(200).json({ ok: true });
      }
    }
    return jsonError(res, 400, 'Action không hợp lệ.');
  } catch (err) {
    console.error('data api error:', err?.message || err);
    return jsonError(res, 500, 'Máy chủ không thể hoàn tất thao tác. Vui lòng thử lại.');
  }
}
