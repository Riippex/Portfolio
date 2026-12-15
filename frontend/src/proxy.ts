import { NextResponse, type NextRequest } from "next/server";
import { getAdminAccess } from "@/modules/admin/access";

export async function proxy(request: NextRequest) {
  // Reject before streaming so the HTTP status reflects the denial.
  // The page independently checks authorization before reading content.
  if (await getAdminAccess(request.headers, process.env) === "denied") {
    return new NextResponse("Not found", {
      status: 404,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/admin/:path*",
};
