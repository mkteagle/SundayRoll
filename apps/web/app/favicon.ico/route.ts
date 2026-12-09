import { NextRequest, NextResponse } from "next/server";

// Browsers request this conventional URL even when metadata names a PNG.
export function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/brand/sunday-roll-icon.png", request.url));
}
