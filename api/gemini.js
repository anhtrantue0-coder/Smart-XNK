import { requireUser, jsonError } from './_auth.js';

const rateBuckets = new Map();
function rateLimited(userId) {
  const now = Date.now(); const item = rateBuckets.get(userId) || { start: now, count: 0 };
  if (now - item.start > 60_000) { item.start = now; item.count = 0; }
  item.count++; rateBuckets.set(userId, item); return item.count > 20;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await requireUser(req);
  if (auth.error) return jsonError(res, auth.status, auth.error);
  if (rateLimited(auth.user.id)) return jsonError(res, 429, 'Bạn đã gửi quá nhiều yêu cầu AI. Vui lòng thử lại sau một phút.');
  const bodySize = Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8');
  if (bodySize > 8 * 1024 * 1024) return jsonError(res, 413, 'Dữ liệu gửi AI vượt quá giới hạn 8 MB.');

  const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Server chua duoc cau hinh GEMINI_API_KEY.' });
  }

  try {
    const { action, payload = {} } = req.body || {};
    if (!['extract_doc', 'lookup_hs'].includes(action)) return jsonError(res, 400, 'Action không hợp lệ.');

    if (action === 'extract_doc') {
      const { docKey, schemaFields, parts } = payload;
      if (!docKey || !Array.isArray(parts) || parts.length > 20) return jsonError(res, 400, 'Dữ liệu chứng từ không hợp lệ.');
      const prompt = `Ban la chuyen gia chung tu XNK & Hai quan Viet Nam. Trich xuat thong tin tu chung tu loai [${docKey.toUpperCase()}] va tra ve DUY NHAT 1 JSON hop le (khong markdown) gom cac khoa: { ${schemaFields} }. Ngay thang dinh dang YYYY-MM-DD; cac truong so chi ghi so thuan tuy; khong tim thay thi de "".`;
      const finalParts = [{ text: prompt }, ...(parts || [])];

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: finalParts }],
            generationConfig: { temperature: 0.1 }
          })
        }
      );

      const data = await response.json();
      if (!response.ok) {
        return res.status(response.status).json({ error: data?.error?.message || 'Loi Gemini API' });
      }
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return res.status(422).json({ error: 'AI khong tra ve JSON hop le.' });
      }
      return res.status(200).json({ data: JSON.parse(jsonMatch[0]) });
    }

    if (action === 'lookup_hs') {
      const { query, direction, targetCO, localMatches } = payload;
      if (!String(query || '').trim()) return jsonError(res, 400, 'Vui lòng nhập nội dung hoặc mã HS cần tra cứu.');
      const contextStr = (localMatches && localMatches.length > 0)
        ? `DU LIEU CHUAN TU KHO NOI BO CUA ADMIN (UU TIEN TUAN THU):
${JSON.stringify(localMatches, null, 2)}`
        : 'Chua co du lieu khop san trong kho noi bo, hay phan tich theo bieu thue XNK Viet Nam & quy dinh chuyen nganh hien hanh.';

      const prompt = `Ban la Chuyen gia Hai quan & XNK tai Viet Nam.
Nguoi dung can tra cuu ma HS va Chinh sach mat hang cho:
- Mo ta / Ma HS nhap vao: "${query}"
- Loai hinh: ${direction === 'EXPORT' ? 'Xuat khau (Export)' : 'Nhap khau (Import)'}
- Form C/O muc tieu: ${targetCO || 'Khong xac dinh'}

${contextStr}

Hay tra ve DUY NHAT 1 JSON hop le (khong markdown) theo cau truc:
{
  "suggested_hs": "Ma HS 8 so goi y (vi du 1905.31.20)",
  "product_summary": "Ten mo ta chuan hai quan",
  "source_type": "KHO_ADMIN" hoac "GEMINI_AI",
  "required_documents": ["Danh sach giay to bat buoc khi thong quan va kiem tra chuyen nganh (vi du: Tu cong bo ATTP, Health Certificate, Kiem dich thuc vat PYTO, Cong bo my pham, C/O Form D...)"],
  "tariff_and_co": "Thong tin thue suat tham chieu, dieu kien huong uu dai C/O va tieu chi xuat xu thuong gap",
  "risk_notes": ["Cac luu y quan trong khi doi chieu chung tu INV, PL, B/L, C/O, HC cho mat hang nay"]
}`;

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2 }
          })
        }
      );

      const data = await response.json();
      if (!response.ok) {
        return res.status(response.status).json({ error: data?.error?.message || 'Loi Gemini API' });
      }
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return res.status(422).json({ error: 'AI khong tra ve JSON hop le.' });
      }
      return res.status(200).json({ data: JSON.parse(jsonMatch[0]) });
    }

    return jsonError(res, 400, 'Action không hợp lệ.');
  } catch (err) {
    console.error('gemini api error:', err?.message || err);
    return jsonError(res, 500, 'Không thể xử lý yêu cầu AI lúc này.');
  }
}
