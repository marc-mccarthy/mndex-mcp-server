const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

// No page may be framed: framing would let another site trick a click on a key, billing or checkout page.
const NO_FRAMING = { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' };

// body is trusted HTML; escape every value put into it.
export function htmlPage(status: number, title: string, body: string, headers: Record<string, string> = {}): Response {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} · MNdex</title></head>
<body>
<h1>${escapeHtml(title)}</h1>
${body}
</body>
</html>
`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers, ...NO_FRAMING } });
}

// Reads a posted form once; each field is its text, or null when the body is not a form or lacks the field.
export async function formFields(request: Request): Promise<(name: string) => string | null> {
  const type = request.headers.get('Content-Type') ?? '';
  const isForm = type.startsWith('application/x-www-form-urlencoded') || type.startsWith('multipart/form-data');
  // A malformed body is the sender's error: the caller answers with the form and a 400, not a 500.
  const form = isForm ? await request.formData().catch(() => null) : null;
  return (name) => {
    const value = form?.get(name);
    return typeof value === 'string' ? value : null;
  };
}

export async function formField(request: Request, name: string): Promise<string | null> {
  return (await formFields(request))(name);
}
