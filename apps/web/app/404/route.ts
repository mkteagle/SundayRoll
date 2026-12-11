const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page not found | SundayRoll</title>
  <style>
    body { margin: 0; min-height: 100svh; display: grid; place-items: center; background: #191913; color: #f7f2e7; font: 16px/1.5 system-ui, sans-serif; }
    main { max-width: 28rem; padding: 2rem; }
    h1 { margin: .25rem 0 .5rem; font-size: clamp(2rem, 8vw, 3rem); line-height: 1.1; }
    p { margin: 0 0 1.25rem; }
    a, small { color: #ffd34e; }
  </style>
</head>
<body>
  <main>
    <small>404</small>
    <h1>Page not found</h1>
    <p>If you were looking for your photo library, SundayRoll is now at sundayroll.app.</p>
    <a href="/">Go to SundayRoll</a>
  </main>
</body>
</html>`;

export function GET() {
  return new Response(page, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
