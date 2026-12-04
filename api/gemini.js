export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Thiếu biến môi trường GEMINI_API_KEY trên Vercel.' });
  }

  const { action, payload } = req.body || {};
  if (!action || !payload) {
    return res.status(400).json({ error: 'Thiếu dữ liệu action hoặc payload.' });
  }

  // Model Gemini thế hệ 3 ưu tiên + model dự phòng nếu key chưa bật quyền truy cập model mới
  const MODELS = [
    process.env.GEMINI_MODEL || 'gemini-3-flash-preview',
    'gemini-3.8-flash',
    'gemini-2.5-flash'
  ];

  async function callGeminiWithFallback(contents, generationConfig) {
    let lastError = null;
    for (const model of MODELS) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents, generationConfig })
      });

      const result = await response.json();
      if (response.ok) {
        const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        return { data: JSON.parse(rawText), usedModel: model };
      }

      lastError = result?.error?.message || `HTTP ${response.status}`;
      // Nếu lỗi do tên model chưa hỗ trợ trên key này (404/400), tự chuyển sang model kế tiếp
      if (response.status !== 404 && response.status !== 400) {
        break;
      }
    }
    throw new Error(lastError || 'Không gọi được Gemini API.');
  }

  try {
    // One-call mode for mixed, multi-document shipment bundles.
    if (action === 'extract_bundle') {
      const { parts } = payload;
      if (!Array.isArray(parts) || !parts.length) {
        return res.status(400).json({ error: 'Bộ hồ sơ không có nội dung để phân tích.' });
      }
      const bundlePrompt = `Bạn là chuyên gia đọc và đối chiếu hồ sơ xuất nhập khẩu tại Việt Nam. Trong cùng bộ hồ sơ có thể có nhiều chứng từ, nhiều trang, trang scan và nhiều loại giấy tờ trộn lẫn. Tự nhận diện từng trang/đoạn thuộc loại nào: sale (Contract/PO), inv (Commercial Invoice), pl (Packing List), bl (Bill of Lading/AWB), co (Certificate of Origin), hc (Health Certificate/giấy phép chuyên ngành). Dựa vào nhãn tên tệp và số trang được cung cấp để ghép các trang cùng chứng từ. Một loại có thể xuất hiện ở nhiều trang; tổng hợp trường dữ liệu tốt nhất từ tất cả trang. Không suy đoán dữ liệu không nhìn thấy.

Trả về duy nhất JSON theo đúng cấu trúc:
{
  "classified_sections": [
    {"doc_type":"sale|inv|pl|bl|co|hc|unknown","source_file":"","pages":[1],"confidence":"high|medium|low"}
  ],
  "documents": {
    "sale": {"docNo":"","docDate":"","shipper":"","consignee":"","incoterms":"","currency":"","totalAmount":"","tolerance":"","pol":"","pod":""},
    "inv": {"docNo":"","docDate":"","shipper":"","consignee":"","goodsDesc":"","hsCode":"","quantity":"","unit":"","incoterms":"","totalAmount":""},
    "pl": {"docNo":"","docDate":"","shipper":"","consignee":"","quantity":"","netWeight":"","grossWeight":"","cbm":"","batchNo":"","expiryDate":""},
    "bl": {"docNo":"","onBoardDate":"","shipper":"","consignee":"","pol":"","pod":"","quantity":"","grossWeight":"","containerSeal":""},
    "co": {"docNo":"","formType":"","issueDate":"","shipper":"","consignee":"","hsCode":"","originCriterion":"","grossWeight":"","fobValue":"","invRef":"","thirdParty":"","issuedRetroactively":""},
    "hc": {"docNo":"","certType":"","issueDate":"","exporter":"","importer":"","goodsDesc":"","quantity":"","batchNo":"","prodDate":"","expiryDate":""}
  },
  "audit_results": [
    {"level":"OK|CRITICAL|WARNING","group":"","docs":"","detail":"","advice":""}
  ]
}

Trong classified_sections, liệt kê từng phần liên tục của một chứng từ, xác định loại và trang tương ứng; dùng trang theo số ghi ở nhãn đầu vào, không gộp các đoạn khác loại. Nếu không nhận diện chắc chắn, dùng unknown và confidence low. Với documents, luôn trả đủ 6 khóa; trường không có chứng từ hoặc không đọc được để chuỗi rỗng. Ngày dùng YYYY-MM-DD; số tiền/số lượng/trọng lượng chỉ dùng số và dấu thập phân, giữ unit riêng nếu có. Với C/O, đọc kỹ HS code, Form, Third Party Invoicing và Issued Retroactively.

Đối chiếu các dữ liệu nhìn thấy giữa mọi chứng từ: số tham chiếu chứng từ (Invoice/Contract/PO và số Invoice tham chiếu trên C/O), mô tả hàng hóa, mã HS (ưu tiên so 6 số đầu), số lượng/số kiện (chỉ so cùng đơn vị), Net/Gross Weight (lưu ý phân biệt), cảng đi POL và cảng đến POD. Thêm mục đối chiếu cho từng nhóm có đủ dữ liệu. Dùng CRITICAL khi có mâu thuẫn rõ ràng, OK khi khớp rõ ràng, WARNING khi thiếu/không đọc chắc chắn hoặc cần người dùng xác nhận; không kết luận khớp nếu thiếu chứng từ/giá trị so sánh. Nêu tên chứng từ và giá trị đã so trong detail; advice phải ngắn gọn, thực tế. Nếu không có dữ liệu để đối chiếu, trả ít nhất một mục WARNING giải thích còn thiếu gì.`;

      const { data, usedModel } = await callGeminiWithFallback([
        { role: 'user', parts: [{ text: bundlePrompt }, ...parts] }
      ], { temperature: 0.1, responseMimeType: 'application/json' });
      return res.status(200).json({ data, model: usedModel });
    }

    // ================= 1. BÓC TÁCH 6 CHỨNG TỪ XNK =================
    if (action === 'extract_doc') {
      const { docKey, schemaFields, parts } = payload;

      const systemPrompt = `Bạn là chuyên gia kiểm tra chứng từ Xuất Nhập Khẩu (FCL, LCL, Air).
Nhiệm vụ: Đọc hình ảnh/PDF/văn bản chứng từ loại "${docKey}" và trích xuất chính xác các trường dữ liệu sau:
{ ${schemaFields} }

Quy tắc bắt buộc:
1. Chỉ trả về duy nhất một đối tượng JSON hợp lệ khớp đúng các key được yêu cầu.
2. Nếu trường nào không có trên chứng từ hoặc bị mờ không đọc chắc chắn, để chuỗi rỗng "" (tuyệt đối không tự bịa số liệu).
3. Các trường ngày tháng chuẩn hóa về định dạng YYYY-MM-DD.
4. Các trường số tiền, trọng lượng, số lượng chỉ giữ số và dấu thập phân (ví dụ: "6850" hoặc "27200.50").
5. Với C/O: kiểm tra kỹ ô đánh dấu "Issued Retroactively" và "Third Party Invoicing", trả về "Yes" hoặc "No".`;

      const contents = [
        {
          role: 'user',
          parts: [{ text: systemPrompt }, ...(parts || [])]
        }
      ];

      const { data, usedModel } = await callGeminiWithFallback(contents, {
        temperature: 0.1,
        responseMimeType: 'application/json'
      });

      return res.status(200).json({ data, model: usedModel });
    }

    // ================= 2. TRA CỨU MÃ HS & CHÍNH SÁCH CHUYÊN NGÀNH =================
    if (action === 'lookup_hs') {
      const { query, direction, targetCO, localMatches = [] } = payload;

      const adminContext = localMatches.length > 0
        ? `Dữ liệu khớp trong Kho Chính Sách Nội Bộ của Admin (ưu tiên tham chiếu hàng đầu):\n${JSON.stringify(localMatches, null, 2)}`
        : 'Chưa có bản ghi khớp trực tiếp trong Kho Nội Bộ của Admin.';

      const prompt = `Bạn là chuyên gia phân loại hàng hóa (HS Code) và chính sách quản lý chuyên ngành Xuất Nhập Khẩu tại Việt Nam.
Thông tin tra cứu:
- Mặt hàng / từ khóa: "${query}"
- Chiều giao dịch: ${direction === 'EXPORT' ? 'Xuất khẩu' : 'Nhập khẩu'}
- Form C/O mục tiêu: ${targetCO || 'Không xác định'}

${adminContext}

Hãy phân tích và trả về kết quả theo đúng cấu trúc JSON sau:
{
  "source_type": "${localMatches.length > 0 ? 'KHO_ADMIN' : 'AI_SUGGEST'}",
  "suggested_hs": "Mã HS 8 số gợi ý (VD: 1905.31.20) hoặc ghi 'Cần bổ sung mô tả' nếu thiếu thông tin",
  "product_summary": "Tóm tắt bản chất mặt hàng và căn cứ phân nhóm",
  "required_documents": [
    "Liệt kê từng giấy tờ chuyên ngành, kiểm tra chất lượng, ATTP, kiểm dịch, công bố... cần có"
  ],
  "tariff_and_co": "Phân tích thuế suất tham chiếu (MFN, VAT) và điều kiện hưởng ưu đãi theo ${targetCO || 'FTA'}",
  "risk_notes": [
    "Các lưu ý đối chiếu chứng từ thực tế (khớp tên hàng, số lô, ngày cấp giấy phép <= ngày On-board B/L...)"
  ]
}

Lưu ý: Nếu mô tả hàng hóa quá chung chung, hãy nêu rõ thông tin kỹ thuật/thành phần cần bổ sung trong risk_notes.`;

      const contents = [{ role: 'user', parts: [{ text: prompt }] }];

      const { data, usedModel } = await callGeminiWithFallback(contents, {
        temperature: 0.2,
        responseMimeType: 'application/json'
      });

      return res.status(200).json({ data, model: usedModel });
    }

    return res.status(400).json({ error: `Action không hợp lệ: ${action}` });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Lỗi xử lý tại AI Server.' });
  }
}
