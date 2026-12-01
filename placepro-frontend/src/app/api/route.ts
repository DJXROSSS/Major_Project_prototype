import { NextResponse } from "next/server";

/**
 * Return the basic JSON response for the frontend API route.
 */
export async function GET() {
  return NextResponse.json({ message: "Hello, world!" });
}
