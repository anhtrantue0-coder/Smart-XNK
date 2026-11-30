export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return res.status(503).json({ error: 'Thiếu SUPABASE_URL hoặc SUPABASE_ANON_KEY trên Vercel.' });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ url, anonKey });
}
